// Nodo "Combinar AEMET" (Code, Run Once for All Items)
// Une las mediciones de la estación de AEMET con los datos del modelo y prepara los días "medidos".
//   - Temperaturas y precipitación: de la estación.
//   - Racha: de la estación si ese día la midió (viene en m/s: x 3,6 = km/h); si no, la del modelo.
//   - Nieve: siempre del modelo (la estación no la mide).
// "fuentes" guarda de dónde sale cada valor, y las alertas se recalculan con los valores medidos.
// Le llega la respuesta de "AEMET datos": un item por día (o { error } si AEMET falló).
const cfg = $('Configuracion').first().json;
const u = cfg.umbrales;
const parte = $('Generar parte').first().json;
const memoria = $getWorkflowStaticData('global');

// AEMET sirve los datos como text/plain: n8n los entrega en { data: "<texto JSON>" }. Si los hubiera
// interpretado como JSON, llegaría un item por día. Se aceptan las dos formas.
const dias = $input.all().flatMap(({ json: j }) => {
  if (j && typeof j.data === 'string') {
    try { const d = JSON.parse(j.data); return Array.isArray(d) ? d : [d]; } catch (e) { return []; }
  }
  return [j];
}).filter(x => x && typeof x.fecha === 'string' && x.indicativo);
const anotar = (resultado, exito) => {
  memoria.aemet = { ...(memoria.aemet || {}), ultimoResultado: resultado, ...(exito ? { ultimoExito: new Date().toISOString() } : {}) };
};
// Si AEMET falló (no hay días en la respuesta), no cuenta como éxito: "Preparar AEMET" reintentará en 30 min.
if (!dias.length || !Array.isArray(parte.registro)) {
  // El motivo, para el estado: 401 suele ser la clave caducada (dura unos 3 meses) y 429, demasiadas peticiones.
  const error = $input.all().map(i => i.json.error).find(Boolean);
  const texto = error ? [error.cause && error.cause.message, error.message].filter(Boolean).join(' ') : '';
  const http = (texto.match(/\b(4\d\d|5\d\d)\b/) || [])[1];
  const motivo = http === '401' ? 'AEMET rechaza la clave (HTTP 401): puede haber caducado; pide una nueva en opendata.aemet.es'
    : http === '429' ? 'AEMET limita las peticiones (HTTP 429); se reintentará'
    : http ? `AEMET respondió con error (HTTP ${http})` : 'AEMET no respondió o no devolvió datos';
  anotar(motivo, false);
  anotarEstado(memoria, 'aemet', false, motivo);
  return [];
}

// AEMET usa coma decimal y "Ip" para precipitación inapreciable.
const num = v => (v === undefined || v === null || v === '') ? null : v === 'Ip' ? 0 : Number(String(v).replace(',', '.'));
const valido = (v, min, max) => v !== null && Number.isFinite(v) && v >= min && v <= max;
const hoy = hoyMadrid();
const modelo = new Map(parte.registro.map(d => [d.fecha, d]));

const filas = [];
for (const a of dias) {
  const m = modelo.get(a.fecha);
  if (a.fecha >= hoy || !m) continue; // solo días pasados que están en el histórico (últimos 30)
  const tmin = num(a.tmin), tmax = num(a.tmax);
  if (!valido(tmin, -50, 45) || !valido(tmax, -50, 45) || tmin > tmax) continue; // sin temperaturas fiables, se queda el modelo
  const rachaMs = num(a.racha);
  const rachaMedida = valido(rachaMs, 0, 85); // hasta ~300 km/h
  const racha = rachaMedida ? Math.round(rachaMs * 3.6 * 10) / 10 : m.racha_kmh;
  const prec = num(a.prec);
  const precip = valido(prec, 0, 500) ? prec : null;

  // Mismas reglas que el parte (src/comun.js), con los valores medidos
  const alertas = alertasDelDia(u, { nieve_cm: m.nieve_cm, racha_kmh: racha, tmin });

  const fuentes = { tmin: 'estacion', tmax: 'estacion', racha_kmh: rachaMedida ? 'estacion' : 'modelo', nieve_cm: 'modelo' };
  if (precip !== null) fuentes.precip_mm = 'estacion';
  filas.push({ fecha: a.fecha, tipo: 'medido', tmin, tmax, nieve_cm: m.nieve_cm, racha_kmh: racha, precip_mm: precip, alertas, fuentes });
}
anotar(`${filas.length} días medidos`, true);
anotarEstado(memoria, 'aemet', true, `${filas.length} días medidos`);
if (!filas.length) return [];
return [{ json: { estacion: parte.estacion, filas } }];
