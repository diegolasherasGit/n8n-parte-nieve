// Nodo "Preparar historico" (Code, Run Once for All Items)
// Prepara los días para guardarlos en PostgreSQL (tabla dia_meteo, ver docker/postgres/esquema.sql).
// Va después de responder: guardar el histórico no hace esperar a nadie, y si la base de datos falla,
// el parte ya ha salido. Solo se guarda con datos en directo; con los de respaldo no hay nada nuevo.
const parte = $('Generar parte').first().json;
if (!Array.isArray(parte.registro) || parte.registro.length === 0) return [];

const filas = parte.registro.map(d => ({
  fecha: d.fecha,
  tipo: d.tipo,
  tmin: d.tmin,
  tmax: d.tmax,
  nieve_cm: d.nieve_cm,
  racha_kmh: d.racha_kmh,
  alertas: d.alertas,
}));
return [{ json: { estacion: parte.estacion, filas } }];
