// Nodo "Validar IA" (Code, Run Once for All Items)
// Comprueba la respuesta de Claude antes de usarla. Si algo no cuadra, el parte sale igual, sin el
// resumen de IA y con el motivo: la IA nunca impide que se publique el parte numérico.
// Le llega la salida de "Claude API" (si se llamó) o la de "Preparar IA" (si no hacía falta llamar).
const prep = $('Preparar IA').first().json;
const memoria = $getWorkflowStaticData('global');
const parte = prep.parte;

const con = (ia) => [{ json: ia ? { ...parte, ia } : parte }];
const noDisponible = (motivo) => con({ disponible: false, motivo });

if (!prep.llamar) return con(prep.ia);

const r = $input.first().json;

// 1. La llamada
if (r.error) {
  // n8n guarda el código HTTP en error.cause.message ("401 - {...}") o en error.message.
  const e = typeof r.error === 'string' ? { message: r.error } : r.error;
  const textos = [e.cause && e.cause.message, e.httpCode, e.message].filter(Boolean).map(String);
  const http = textos.map(t => (t.match(/^(\d{3})\b/) || [])[1]).find(Boolean);
  const MOTIVOS = { 401: 'la clave de la API no es válida', 403: 'la clave no tiene permiso para este modelo',
    429: 'se ha superado el límite de uso de la API o no queda crédito', 529: 'la API está saturada' };
  const motivo = MOTIVOS[http] || (http >= 500 ? 'la API de Anthropic no está disponible' : 'la API no respondió correctamente');
  return noDisponible(`${motivo}${http ? ` (HTTP ${http})` : ''}`);
}
if (r.stop_reason === 'refusal') return noDisponible('el modelo rechazó la petición');
if (r.stop_reason === 'max_tokens') return noDisponible('la respuesta llegó cortada (max_tokens)');
if (r.stop_reason !== 'end_turn') return noDisponible(`respuesta inesperada de la API (stop_reason: ${r.stop_reason})`);

// 2. El formato: el texto debe ser el JSON del esquema
const texto = (Array.isArray(r.content) ? r.content : []).filter(b => b.type === 'text').map(b => b.text).join('');
let out;
try { out = JSON.parse(texto); } catch (e) { return noDisponible('la respuesta no es un JSON válido'); }

const errores = [];
const esTexto = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
if (!out || typeof out !== 'object' || Array.isArray(out)) errores.push('no es un objeto');
else {
  if (!esTexto(out.titular, 120)) errores.push('titular vacío o demasiado largo');
  if (!esTexto(out.resumen, 600)) errores.push('resumen vacío o demasiado largo');
  if (!['tranquilo', 'precaucion', 'peligro'].includes(out.nivel)) errores.push('nivel desconocido');
  if (!Array.isArray(out.recomendaciones) || out.recomendaciones.length < 1 || out.recomendaciones.length > 3 ||
      !out.recomendaciones.every(x => esTexto(x, 200))) errores.push('recomendaciones no válidas');
  const extra = Object.keys(out).filter(k => !['titular', 'resumen', 'nivel', 'recomendaciones'].includes(k));
  if (extra.length) errores.push(`campos inesperados: ${extra.join(', ')}`);
}
if (errores.length) return noDisponible(`la respuesta no cumple el formato (${errores.join('; ')})`);

// 3. El contenido: coherente con los datos calculados por el sistema
if (parte.hayAlertas && out.nivel === 'tranquilo') return noDisponible('el texto dice "tranquilo" pero hay alertas');
if (!parte.hayAlertas && out.nivel !== 'tranquilo') return noDisponible('el texto avisa de un peligro, pero no hay alertas');

// Ninguna cifra inventada: cada número del texto tiene que salir de los datos (valores, umbrales o días).
const permitidos = [];
for (const d of parte.dias) {
  for (const v of [d.tmin, d.tmax, d.nieve_cm, d.racha_kmh]) permitidos.push(v, Math.abs(v), Math.round(v), Math.abs(Math.round(v)));
  permitidos.push(Number(d.fecha.slice(8, 10)));
}
for (const v of Object.values(prep.datos.umbrales)) permitidos.push(v, Math.abs(v));
const todoElTexto = [out.titular, out.resumen, ...out.recomendaciones].join(' ');
const inventados = (todoElTexto.match(/\d+(?:[.,]\d+)?/g) || [])
  .map(s => Number(s.replace(',', '.')))
  .filter(n => !permitidos.some(p => Math.abs(p - n) < 0.051));
if (inventados.length) return noDisponible(`el texto incluye cifras que no están en los datos (${[...new Set(inventados)].join(', ')})`);

// Todo correcto: se guarda para no volver a pedirlo mientras los datos no cambien.
const ia = {
  disponible: true,
  titular: out.titular.trim(),
  resumen: out.resumen.trim(),
  nivel: out.nivel,
  recomendaciones: out.recomendaciones.map(x => x.trim()),
  modelo: r.model,
  generado: new Date().toISOString(),
};
memoria.ia = { clave: prep.clave, resultado: ia };
return con(ia);
