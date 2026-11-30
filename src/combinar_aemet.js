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
if (!dias.length || !Array.isArray(parte.registro)) { anotar('sin datos de AEMET', false); return []; }

// AEMET usa coma decimal y "Ip" para precipitación inapreciable.
const num = v => (v === undefined || v === null || v === '') ? null : v === 'Ip' ? 0 : Number(String(v).replace(',', '.'));
const valido = (v, min, max) => v !== null && Number.isFinite(v) && v >= min && v <= max;
const hoy = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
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

  const alertas = [];
  if (m.nieve_cm >= u.nieve_cm) alertas.push(`NEVADA FUERTE (>= ${u.nieve_cm} cm)`);
  if (racha >= u.racha_kmh) alertas.push(`VIENTO FUERTE: posible cierre de remontes (rachas >= ${u.racha_kmh} km/h)`);
  if (tmin <= u.frio_c) alertas.push(`FRÍO INTENSO (<= ${u.frio_c} °C)`);

  const fuentes = { tmin: 'estacion', tmax: 'estacion', racha_kmh: rachaMedida ? 'estacion' : 'modelo', nieve_cm: 'modelo' };
  if (precip !== null) fuentes.precip_mm = 'estacion';
  filas.push({ fecha: a.fecha, tipo: 'medido', tmin, tmax, nieve_cm: m.nieve_cm, racha_kmh: racha, precip_mm: precip, alertas, fuentes });
}
anotar(`${filas.length} días medidos`, true);
if (!filas.length) return [];
return [{ json: { estacion: parte.estacion, filas } }];
