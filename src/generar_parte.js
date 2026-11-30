// Nodo "Generar parte" (Code, Run Once for All Items)
// Siempre devuelve datos: en directo si la API responde; si falla, el último dato real guardado.
const cfg = $('Configuracion').first().json;
const u = cfg.umbrales;
const memoria = $getWorkflowStaticData('global');
const entrada = $input.first().json;
// Control de calidad: la respuesta debe tener todas las series, mismo largo y valores plausibles.
function validar(daily) {
  if (!daily || !Array.isArray(daily.time) || daily.time.length === 0) return false;
  const rangos = {
    temperature_2m_max: [-50, 45], temperature_2m_min: [-50, 45],
    snowfall_sum: [0, 300], wind_gusts_10m_max: [0, 300],
  };
  return Object.entries(rangos).every(([k, [min, max]]) =>
    Array.isArray(daily[k]) && daily[k].length === daily.time.length &&
    daily[k].every(v => typeof v === 'number' && v >= min && v <= max));
}
// El dato guardado solo sirve si es del mismo punto (por si se cambian las coordenadas).
const lugar = `${cfg.latitud},${cfg.longitud},${cfg.altitud}`;
const guardado = memoria.ultimo && memoria.ultimo.lugar === lugar ? memoria.ultimo : null;
let d = validar(entrada.daily) ? entrada.daily : null;
let origen = 'en directo';
let actualizado = new Date().toISOString();
if (d) {
  memoria.ultimo = { daily: d, actualizado, lugar };
  anotarEstado(memoria, 'openMeteo', true, 'datos en directo');
} else if (guardado) {
  d = guardado.daily;
  actualizado = guardado.actualizado;
  origen = entrada.daily ? 'último dato conocido (la API devolvió datos no válidos)' : 'último dato conocido (la API no respondió)';
  anotarEstado(memoria, 'openMeteo', false, entrada.daily ? 'datos no válidos; se usan los de respaldo' : 'no responde; se usan los datos de respaldo');
} else {
  anotarEstado(memoria, 'openMeteo', false, 'no responde y no hay datos de respaldo');
  throw new Error('Open-Meteo no responde y todavía no hay datos guardados');
}
// El parte es de hoy en adelante. Open-Meteo devuelve también los días anteriores (past_days), que van
// al histórico; y el dato guardado puede ser viejo: se marca como caducado si tiene más de 24 h.
const MAX_EDAD_MS = 24 * 60 * 60 * 1000;
const hoy = hoyMadrid();
const caducado = Date.now() - Date.parse(actualizado) > MAX_EDAD_MS;
const todos = d.time.map((_, i) => {
  const fecha = d.time[i];
  const nieve = d.snowfall_sum[i];
  const racha = d.wind_gusts_10m_max[i];
  const alertas = alertasDelDia(u, { nieve_cm: nieve, racha_kmh: racha, tmin: d.temperature_2m_min[i] });
  return {
    fecha,
    tmin: d.temperature_2m_min[i],
    tmax: d.temperature_2m_max[i],
    nieve_cm: nieve,
    racha_kmh: racha,
    alertas,
  };
});
const dias = todos.filter(x => x.fecha >= hoy);
// Para el histórico (PostgreSQL): todos los días, solo con datos en directo (no con los de respaldo).
const registro = origen === 'en directo'
  // Los días pasados de Open-Meteo son una estimación de su modelo, no mediciones: "estimado".
  ? todos.map(x => ({ ...x, tipo: x.fecha < hoy ? 'estimado' : 'previsto' }))
  : undefined;
const hayAlertas = dias.some(x => x.alertas.length > 0);
const resumen = dias.map(x =>
  `${x.fecha}: ${x.tmin}/${x.tmax} °C, nieve ${x.nieve_cm} cm, rachas ${x.racha_kmh} km/h` +
  (x.alertas.length ? ` -> ${x.alertas.join('; ')}` : '')
).join('\n');
return [{ json: { estacion: cfg.estacion, origen, actualizado, caducado, hayAlertas, resumen, dias, registro } }];
