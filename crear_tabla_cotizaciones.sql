CREATE TABLE cotizaciones (
    cotizacion BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    cliente TEXT NOT NULL,
    origen TEXT NOT NULL,
    destino TEXT NOT NULL,
    equipo TEXT NOT NULL,
    unidad NUMERIC NOT NULL,
    mercaderia TEXT NOT NULL,
    precio TEXT NOT NULL,
    moneda TEXT NOT NULL,
    creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);
