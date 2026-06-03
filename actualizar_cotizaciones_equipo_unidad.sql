ALTER TABLE cotizaciones
ADD COLUMN IF NOT EXISTS equipo TEXT NOT NULL DEFAULT '';

UPDATE cotizaciones
SET equipo = unidad
WHERE equipo = ''
  AND unidad::TEXT !~ '^[0-9]+([,.][0-9]+)?$';

ALTER TABLE cotizaciones
ALTER COLUMN unidad TYPE NUMERIC
USING CASE
    WHEN unidad::TEXT ~ '^[0-9]+([,.][0-9]+)?$'
    THEN replace(unidad::TEXT, ',', '.')::NUMERIC
    ELSE 1
END;

ALTER TABLE cotizaciones
ALTER COLUMN unidad SET DEFAULT 1;

ALTER TABLE cotizaciones
ALTER COLUMN unidad SET NOT NULL;
