-- Esquema de la base de datos del parte de nieve.
-- PostgreSQL lo ejecuta automáticamente la primera vez que arranca (volumen vacío).

-- Un registro por estación y día: los pasados ("registrado", según Open-Meteo) y los previstos.
-- Cada consulta actualiza los días que ya existen: un día previsto pasa a "registrado" cuando ya ha pasado.
CREATE TABLE IF NOT EXISTS dia_meteo (
  estacion     text        NOT NULL,
  fecha        date        NOT NULL,
  tipo         text        NOT NULL CHECK (tipo IN ('registrado', 'previsto')),
  tmin         numeric(4,1) NOT NULL,
  tmax         numeric(4,1) NOT NULL,
  nieve_cm     numeric(5,1) NOT NULL,
  racha_kmh    numeric(5,1) NOT NULL,
  alertas      jsonb       NOT NULL DEFAULT '[]',
  actualizado  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (estacion, fecha)
);
