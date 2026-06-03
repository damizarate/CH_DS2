const http = require("http");
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

const PORT = Number(process.env.PORT || 3000);
const DB_HOST = process.env.PGHOST || "localhost";
const DB_PORT = process.env.PGPORT || "5432";
const DB_NAME = process.env.PGDATABASE || "cotizaciones_dez";
const DB_USER = process.env.PGUSER || "postgres";
const PSQL_EXE = process.env.PSQL_EXE || (process.platform === "win32" ? "C:\\Program Files\\PostgreSQL\\17\\bin\\psql.exe" : "psql");

const publicDir = __dirname;

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function leerJson(req) {
  return new Promise((resolve, reject) => {
    let body = "";

    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) {
        req.destroy();
        reject(new Error("La solicitud es demasiado grande."));
      }
    });

    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error("JSON invalido."));
      }
    });

    req.on("error", reject);
  });
}

function sendFile(res, filePath, contentType) {
  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Archivo no encontrado");
      return;
    }

    res.writeHead(200, { "Content-Type": contentType });
    res.end(data);
  });
}

function contentTypePorArchivo(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  const tipos = {
    ".html": "text/html; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".svg": "image/svg+xml; charset=utf-8",
  };

  return tipos[extension] || "application/octet-stream";
}

function sqlTexto(value) {
  const hex = Buffer.from(String(value ?? ""), "utf8").toString("hex");
  return `convert_from(decode('${hex}', 'hex'), 'UTF8')`;
}

function campoRequerido(datos, campo) {
  return String(datos[campo] ?? "").trim();
}

function numeroRequerido(datos, campo) {
  const valor = Number(String(datos[campo] ?? "").replace(",", "."));
  return Number.isFinite(valor) && valor > 0 ? valor : null;
}

function numeroOpcional(datos, campo) {
  const texto = String(datos[campo] ?? "").trim();
  if (!texto) return null;
  const valor = Number(texto.replace(",", "."));
  return Number.isFinite(valor) && valor >= 0 ? valor : null;
}

const tablasPermitidas = {
  "/api/clientes": "clientes",
  "/api/condiciones": "condiciones",
  "/api/equipos": "equipos",
  "/api/origenes_destinos": "origenes_destinos",
};

function obtenerRegistros(res, tabla) {
  const args = [
    "-h", DB_HOST,
    "-p", DB_PORT,
    "-U", DB_USER,
    "-d", DB_NAME,
    "-t",
    "-A",
    "-c", `SELECT nombre FROM ${tabla} ORDER BY nombre;`,
  ];

  const env = {
    ...process.env,
    PGCLIENTENCODING: "UTF8",
  };

  execFile(PSQL_EXE, args, { env, windowsHide: true }, (error, stdout, stderr) => {
    if (error) {
      sendJson(res, 500, {
        error: `No se pudieron leer los datos desde la tabla ${tabla}.`,
        detalle: stderr.trim() || error.message,
      });
      return;
    }

    const condiciones = stdout
      .split(/\r?\n/)
      .map((nombre) => nombre.trim())
      .filter(Boolean)
      .map((nombre) => ({ nombre }));

    sendJson(res, 200, condiciones);
  });
}

function obtenerMercaderias(res) {
  const args = [
    "-h", DB_HOST,
    "-p", DB_PORT,
    "-U", DB_USER,
    "-d", DB_NAME,
    "-t",
    "-A",
    "-c", `
      SELECT encode(convert_to(row_to_json(t)::TEXT, 'UTF8'), 'hex')
      FROM (
        SELECT
          nombre,
          COALESCE(largo::TEXT, '') AS largo,
          COALESCE(ancho::TEXT, '') AS ancho,
          COALESCE(alto::TEXT, '') AS alto,
          COALESCE(peso::TEXT, '') AS peso
        FROM mercaderias
        ORDER BY nombre
      ) t;
    `,
  ];

  const env = {
    ...process.env,
    PGCLIENTENCODING: "UTF8",
  };

  execFile(PSQL_EXE, args, { env, windowsHide: true }, (error, stdout, stderr) => {
    if (error) {
      sendJson(res, 500, {
        error: "No se pudieron leer los datos desde la tabla mercaderias.",
        detalle: stderr.trim() || error.message,
      });
      return;
    }

    try {
      const mercaderias = stdout
        .split(/\r?\n/)
        .map((linea) => linea.trim())
        .filter(Boolean)
        .map((linea) => JSON.parse(Buffer.from(linea, "hex").toString("utf8")));

      sendJson(res, 200, mercaderias);
    } catch (parseError) {
      sendJson(res, 500, {
        error: "No se pudo interpretar la tabla mercaderias.",
        detalle: parseError.message,
      });
    }
  });
}

function obtenerProximaCotizacion(res) {
  const args = [
    "-h", DB_HOST,
    "-p", DB_PORT,
    "-U", DB_USER,
    "-d", DB_NAME,
    "-t",
    "-A",
    "-c", "SELECT COALESCE(MAX(cotizacion), 0) + 1 FROM cotizaciones;",
  ];

  const env = {
    ...process.env,
    PGCLIENTENCODING: "UTF8",
  };

  execFile(PSQL_EXE, args, { env, windowsHide: true }, (error, stdout, stderr) => {
    if (error) {
      sendJson(res, 500, {
        error: "No se pudo consultar la proxima cotizacion.",
        detalle: stderr.trim() || error.message,
      });
      return;
    }

    const numero = Number(stdout.split(/\r?\n/).find((linea) => /^\d+$/.test(linea.trim()))?.trim());
    sendJson(res, 200, {
      cotizacion: numero,
      codigo: `COT-${String(numero).padStart(6, "0")}`,
    });
  });
}

function obtenerHistorialCotizaciones(res, filtros = {}) {
  const condiciones = [];
  if (filtros.cliente) {
    condiciones.push(`cliente ILIKE ${sqlTexto(`%${filtros.cliente}%`)}`);
  }
  if (filtros.mercaderia) {
    condiciones.push(`mercaderia ILIKE ${sqlTexto(`%${filtros.mercaderia}%`)}`);
  }

  const where = condiciones.length ? `WHERE ${condiciones.join(" AND ")}` : "";
  const args = [
    "-h", DB_HOST,
    "-p", DB_PORT,
    "-U", DB_USER,
    "-d", DB_NAME,
    "-t",
    "-A",
    "-c", `
      SELECT encode(convert_to(row_to_json(t)::TEXT, 'UTF8'), 'hex')
      FROM (
        SELECT
          cotizacion,
          ('COT-' || lpad(cotizacion::TEXT, 6, '0')) AS codigo,
          cliente,
          origen,
          destino,
          equipo,
          unidad::TEXT AS unidad,
          mercaderia,
          COALESCE(largo::TEXT, '') AS largo,
          COALESCE(ancho::TEXT, '') AS ancho,
          COALESCE(alto::TEXT, '') AS alto,
          COALESCE(peso::TEXT, '') AS peso,
          precio,
          moneda,
          to_char(creado_en, 'DD/MM/YYYY HH24:MI') AS creado_en
        FROM cotizaciones
        ${where}
        ORDER BY cotizacion DESC
        LIMIT 200
      ) t;
    `,
  ];

  const env = {
    ...process.env,
    PGCLIENTENCODING: "UTF8",
  };

  execFile(PSQL_EXE, args, { env, windowsHide: true }, (error, stdout, stderr) => {
    if (error) {
      sendJson(res, 500, {
        error: "No se pudo consultar el historial de cotizaciones.",
        detalle: stderr.trim() || error.message,
      });
      return;
    }

    try {
      const historial = stdout
        .split(/\r?\n/)
        .map((linea) => linea.trim())
        .filter(Boolean)
        .map((linea) => JSON.parse(Buffer.from(linea, "hex").toString("utf8")));

      sendJson(res, 200, historial);
    } catch (parseError) {
      sendJson(res, 500, {
        error: "No se pudo interpretar el historial de cotizaciones.",
        detalle: parseError.message,
      });
    }
  });
}

async function guardarCotizacion(req, res) {
  try {
    const datos = await leerJson(req);
    const ingresoManual = datos.ingresoManual === true || datos.ingresoManual === "true";
    const cotizacion = {
      cliente: campoRequerido(datos, "cliente"),
      origen: campoRequerido(datos, "origen"),
      destino: campoRequerido(datos, "destino"),
      equipo: campoRequerido(datos, "equipo"),
      unidad: numeroRequerido(datos, "unidad"),
      mercaderia: campoRequerido(datos, "mercaderia"),
      largo: ingresoManual ? null : numeroOpcional(datos, "largo"),
      ancho: ingresoManual ? null : numeroOpcional(datos, "ancho"),
      alto: ingresoManual ? null : numeroOpcional(datos, "alto"),
      peso: ingresoManual ? null : numeroOpcional(datos, "peso"),
      precio: campoRequerido(datos, "precio"),
      moneda: campoRequerido(datos, "moneda"),
    };

    const camposObligatorios = ["cliente", "origen", "destino", "unidad", "mercaderia", "precio", "moneda"];
    const faltantes = camposObligatorios
      .filter((campo) => !cotizacion[campo]);

    if (faltantes.length) {
      sendJson(res, 400, {
        error: "Faltan campos obligatorios.",
        campos: faltantes,
      });
      return;
    }

    const sql = `
      INSERT INTO clientes (nombre)
      VALUES (${sqlTexto(cotizacion.cliente)})
      ON CONFLICT (nombre) DO NOTHING;

      INSERT INTO origenes_destinos (nombre)
      VALUES (${sqlTexto(cotizacion.origen)})
      ON CONFLICT (nombre) DO NOTHING;

      INSERT INTO origenes_destinos (nombre)
      VALUES (${sqlTexto(cotizacion.destino)})
      ON CONFLICT (nombre) DO NOTHING;

      INSERT INTO mercaderias (nombre, largo, ancho, alto, peso)
      VALUES (
        ${sqlTexto(cotizacion.mercaderia)},
        ${cotizacion.largo ?? "NULL"},
        ${cotizacion.ancho ?? "NULL"},
        ${cotizacion.alto ?? "NULL"},
        ${cotizacion.peso ?? "NULL"}
      )
      ON CONFLICT (nombre) DO UPDATE SET
        largo = COALESCE(EXCLUDED.largo, mercaderias.largo),
        ancho = COALESCE(EXCLUDED.ancho, mercaderias.ancho),
        alto = COALESCE(EXCLUDED.alto, mercaderias.alto),
        peso = COALESCE(EXCLUDED.peso, mercaderias.peso);

      INSERT INTO cotizaciones (cliente, origen, destino, equipo, unidad, mercaderia, largo, ancho, alto, peso, precio, moneda)
      VALUES (
        ${sqlTexto(cotizacion.cliente)},
        ${sqlTexto(cotizacion.origen)},
        ${sqlTexto(cotizacion.destino)},
        ${sqlTexto(cotizacion.equipo)},
        ${cotizacion.unidad},
        ${sqlTexto(cotizacion.mercaderia)},
        ${cotizacion.largo ?? "NULL"},
        ${cotizacion.ancho ?? "NULL"},
        ${cotizacion.alto ?? "NULL"},
        ${cotizacion.peso ?? "NULL"},
        ${sqlTexto(cotizacion.precio)},
        ${sqlTexto(cotizacion.moneda)}
      )
      RETURNING cotizacion;
    `;

    const args = [
      "-h", DB_HOST,
      "-p", DB_PORT,
      "-U", DB_USER,
      "-d", DB_NAME,
      "-t",
      "-A",
      "-c", sql,
    ];

    const env = {
      ...process.env,
      PGCLIENTENCODING: "UTF8",
    };

    execFile(PSQL_EXE, args, { env, windowsHide: true }, (error, stdout, stderr) => {
      if (error) {
        sendJson(res, 500, {
          error: "No se pudo guardar la cotizacion en PostgreSQL.",
          detalle: stderr.trim() || error.message,
        });
        return;
      }

      const lineaNumero = stdout
        .split(/\r?\n/)
        .map((linea) => linea.trim())
        .find((linea) => /^\d+$/.test(linea));

      const numero = Number(lineaNumero);
      if (!Number.isFinite(numero)) {
        sendJson(res, 500, {
          error: "La cotizacion se guardo, pero no se pudo leer el numero generado.",
          detalle: stdout.trim(),
        });
        return;
      }

      sendJson(res, 201, {
        mensaje: "Cotizacion guardada correctamente.",
        cotizacion: numero,
        codigo: `COT-${String(numero).padStart(6, "0")}`,
      });
    });
  } catch (error) {
    sendJson(res, 400, {
      error: error.message,
    });
  }
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === "POST" && url.pathname === "/api/cotizaciones") {
    guardarCotizacion(req, res);
    return;
  }

  if (url.pathname === "/api/proxima-cotizacion") {
    obtenerProximaCotizacion(res);
    return;
  }

  if (url.pathname === "/api/historial") {
    obtenerHistorialCotizaciones(res, {
      cliente: url.searchParams.get("cliente") || "",
      mercaderia: url.searchParams.get("mercaderia") || "",
    });
    return;
  }

  if (url.pathname === "/api/mercaderias") {
    obtenerMercaderias(res);
    return;
  }

  if (tablasPermitidas[url.pathname]) {
    obtenerRegistros(res, tablasPermitidas[url.pathname]);
    return;
  }

  if (url.pathname === "/" || url.pathname === "/index.html") {
    sendFile(res, path.join(publicDir, "index.html"), "text/html; charset=utf-8");
    return;
  }

  const requestedPath = path.normalize(decodeURIComponent(url.pathname.replace(/^\/+/, "")));
  const assetPath = path.join(publicDir, requestedPath);
  if (assetPath.startsWith(publicDir) && fs.existsSync(assetPath) && fs.statSync(assetPath).isFile()) {
    sendFile(res, assetPath, contentTypePorArchivo(assetPath));
    return;
  }

  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Ruta no encontrada");
});

server.listen(PORT, () => {
  console.log(`Mockup conectado a PostgreSQL: http://localhost:${PORT}`);
  console.log(`Base: ${DB_NAME} | Usuario: ${DB_USER}`);
});
