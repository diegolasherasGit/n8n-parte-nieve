-- Esquema de la base de datos del parte de nieve.
-- Lo aplica el servicio "postgres-esquema" en cada arranque: todo es idempotente (se puede ejecutar
-- las veces que haga falta), así que sirve tanto para crear la base de datos como para actualizarla.

-- Un registro por estación y día. Cada consulta actualiza los días que ya existen.
--   estimado: día pasado, según el modelo de Open-Meteo (no es una medición)
--   medido:   día pasado, medido por una estación meteorológica (AEMET)
--   previsto: hoy y los próximos días
CREATE TABLE IF NOT EXISTS dia_meteo (
  estacion     text        NOT NULL,
  fecha        date        NOT NULL,
  tipo         text        NOT NULL,
  tmin         numeric(4,1) NOT NULL,
  tmax         numeric(4,1) NOT NULL,
  nieve_cm     numeric(5,1) NOT NULL,
  racha_kmh    numeric(5,1) NOT NULL,
  alertas      jsonb       NOT NULL DEFAULT '[]',
  actualizado  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (estacion, fecha)
);

-- Migración (30-11-2026): "registrado" pasa a llamarse "estimado" (eran datos del modelo, no mediciones)
-- y se admite "medido" para los datos de estación.
ALTER TABLE dia_meteo DROP CONSTRAINT IF EXISTS dia_meteo_tipo_check;
UPDATE dia_meteo SET tipo = 'estimado' WHERE tipo = 'registrado';
ALTER TABLE dia_meteo ADD CONSTRAINT dia_meteo_tipo_check CHECK (tipo IN ('estimado', 'medido', 'previsto'));

-- Migración (30-11-2026): mediciones de la estación de AEMET.
--   precip_mm: precipitación medida (la estación no mide nieve; null si no hay medición)
--   fuentes:   de dónde sale cada valor en los días medidos, p. ej. {"tmin": "estacion", "racha_kmh": "modelo"}
--              (vacío = todo del modelo)
ALTER TABLE dia_meteo ADD COLUMN IF NOT EXISTS precip_mm numeric(5,1);
ALTER TABLE dia_meteo ADD COLUMN IF NOT EXISTS fuentes jsonb NOT NULL DEFAULT '{}';
