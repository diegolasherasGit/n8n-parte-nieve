// Nodo "Validar IA" (Code, Run Once for All Items)
// Comprueba la respuesta de la IA (Claude u Ollama) antes de usarla. Si algo no cuadra, el parte sale igual, sin el
// resumen de IA y con el motivo: la IA nunca impide que se publique el parte numérico.
// Le llega la salida de "Claude API" u "Ollama local" (si se llamó) o la de "Preparar IA" (si no hacía falta).
// Las comprobaciones de formato y contenido son las mismas para los dos proveedores.
const prep = $('Preparar IA').first().json;
const memoria = $getWorkflowStaticData('global');
const parte = prep.parte;

const con = (ia) => [{ json: ia ? { ...parte, ia } : parte }];
// Si se llamó a la IA y no salió bien, queda apuntado (para el estado y la vigilancia).
const noDisponible = (motivo) => { anotarEstado(memoria, 'ia', false, motivo); return con({ disponible: false, motivo }); };

if (!prep.llamar) return con(prep.ia);

const r = $input.first().json;
const ollama = prep.proveedor === 'ollama';
const QUIEN = ollama ? 'Ollama' : 'la API de Anthropic';

// 1. La llamada
if (r.error) {
  // n8n guarda el código HTTP en error.cause.message ("401 - {...}") o en error.message.
  const e = typeof r.error === 'string' ? { message: r.error } : r.error;
  const textos = [e.cause && e.cause.message, e.cause && e.cause.code, e.httpCode, e.message, e.description].filter(Boolean).map(String);
  const http = textos.map(t => (t.match(/^(\d{3})\b/) || [])[1]).find(Boolean);
  const todo = textos.join(' ');
  if (/ECONNREFUSED|ENOTFOUND|EAI_AGAIN/.test(todo)) {
    return noDisponible(ollama ? 'no se pudo conectar con Ollama (¿está arrancado el perfil ia-local?)' : 'no se pudo conectar con la API de Anthropic');
  }
  if (!http && /timeout|ETIMEDOUT|ECONNABORTED/i.test(todo)) return noDisponible(`${QUIEN} tardó demasiado en responder`);
  const MOTIVOS = ollama
    ? { 404: 'el modelo no está descargado en Ollama' }
    : { 401: 'la clave de la API no es válida', 403: 'la clave no tiene permiso para este modelo',
        429: 'se ha superado el límite de uso de la API o no queda crédito', 529: 'la API está saturada' };
  const motivo = MOTIVOS[http] || (http >= 500 ? `${QUIEN} no está disponible` : `${QUIEN} no respondió correctamente`);
  return noDisponible(`${motivo}${http ? ` (HTTP ${http})` : ''}`);
}
let texto;
if (ollama) {
  if (r.done_reason === 'length') return noDisponible('la respuesta llegó cortada (límite de longitud)');
  if (!r.message || typeof r.message.content !== 'string') return noDisponible('respuesta inesperada de Ollama');
  texto = r.message.content;
} else {
  if (r.stop_reason === 'refusal') return noDisponible('el modelo rechazó la petición');
  if (r.stop_reason === 'max_tokens') return noDisponible('la respuesta llegó cortada (max_tokens)');
  if (r.stop_reason !== 'end_turn') return noDisponible(`respuesta inesperada de la API (stop_reason: ${r.stop_reason})`);
  texto = (Array.isArray(r.content) ? r.content : []).filter(b => b.type === 'text').map(b => b.text).join('');
}

// 2. El formato: el texto debe ser el JSON del esquema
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

// El nivel puede ser "tranquilo" y el texto contradecirlo (caso real con un modelo pequeño: titular
// "Alerta de nieve" en un día sin alertas). Si el sistema no ha detectado alertas, el texto no puede
// hablar de alertas, peligro o cierres, salvo en negativo ("sin alertas", "no hay riesgo de cierre").
// Es una comprobación por palabras: caza los errores más probables, no entiende el texto.
if (!parte.hayAlertas) {
  const L = '\\p{L}'; // letras, incluidas las acentuadas (\b de JavaScript no las reconoce)
  const ALARMA = `(?:alertas?|peligros[oa]s?|peligros?|cierres?|cerrar(?:án|a)?|cerrad[oa]s?)`;
  const NEGACION = `(?:sin|ningun[oa]?|ningún|no hay|no habrá|no se esperan?|no se prevén|no se prevé|tampoco)`;
  const conNegacion = new RegExp(`(?<!${L})${NEGACION}(?:\\s+[${L}]+){0,3}?\\s+${ALARMA}(?!${L})`, 'giu');
  const alarma = new RegExp(`(?<!${L})${ALARMA}(?!${L})`, 'iu');
  const texto = [out.titular, out.resumen, ...out.recomendaciones].join(' \n ').replace(conNegacion, ' ');
  const palabra = texto.match(alarma);
  if (palabra) return noDisponible(`el texto habla de "${palabra[0].toLowerCase()}", pero no hay alertas`);
}

// Ninguna cifra inventada: cada número del texto tiene que salir de los datos: los exactos del parte,
// los redondeados que vio el modelo, los umbrales o el día del mes.
const permitidos = [];
const valores = [
  ...parte.dias.flatMap(d => [d.tmin, d.tmax, d.nieve_cm, d.racha_kmh]),
  ...prep.datos.dias.flatMap(d => [d.temperatura_min_c, d.temperatura_max_c, d.nieve_cm, d.rachas_kmh]),
];
for (const v of valores) permitidos.push(v, Math.abs(v), Math.round(v), Math.abs(Math.round(v)));
for (const d of parte.dias) permitidos.push(Number(d.fecha.slice(8, 10)));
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
  proveedor: prep.proveedor,
  generado: new Date().toISOString(),
};
memoria.ia = { clave: prep.clave, resultado: ia };
anotarEstado(memoria, 'ia', true, `${prep.proveedor}: resumen generado`);
return con(ia);
