// Utilidades compartidas por los tests: simulador de nodos Code y datos de ejemplo.
// No es un archivo de tests (node --test solo ejecuta *.test.js).
const fs = require('node:fs');
const path = require('node:path');

// Igual que build_workflow.js: cada nodo lleva delante src/comun.js
const COMUN = fs.readFileSync(path.join(__dirname, '..', 'src', 'comun.js'), 'utf8');
const codigoNodo = nombre => `${COMUN}\n${fs.readFileSync(path.join(__dirname, '..', 'src', nombre), 'utf8')}`;

// Ejecuta el codigo de un nodo Code fuera de n8n, simulando $input, $env, $() y el static data.
//   programado / prueba: simula que el flujo lo ha lanzado "Cada dia 07:30" o "Webhook probar correo".
//   nodos: salida de otros nodos que el codigo lee con $('Nombre').first().json
// Devuelve el json del primer item, o null si el nodo no devuelve ninguno.
function ejecutarNodo(nombre, json, memoria = {}, { env = {}, cfg, programado = false, prueba = false, nodos = {} } = {}) {
  const code = codigoNodo(nombre);
  const $input = { first: () => ({ json }) };
  const $getWorkflowStaticData = () => memoria;
  // La configuracion completa solo hace falta a los nodos que la leen (no a ella misma ni a la de los avisos)
  const config = cfg || (['configuracion.js', 'config_avisos.js'].includes(nombre) ? null : ejecutarNodo('configuracion.js', {}, {}, { env }));
  const $ = nodo => {
    if (nodo === 'Configuracion') return { first: () => ({ json: config }) };
    if (nodo === 'Cada dia 07:30') return { isExecuted: programado };
    if (nodo === 'Webhook probar correo') return { isExecuted: prueba };
    if (nodo in nodos) return { first: () => ({ json: nodos[nodo] }), isExecuted: true };
    throw new Error(`nodo inesperado: ${nodo}`);
  };
  const salida = new Function('$input', '$getWorkflowStaticData', '$env', '$', code)($input, $getWorkflowStaticData, env, $);
  return salida.length ? salida[0].json : null;
}

const diaMadrid = (offset = 0) =>
  new Date(Date.now() + offset * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });

// Punto por defecto (configuracion.js): los datos de respaldo solo se usan si son de este punto
const LUGAR_POR_DEFECTO = '42.7656,-0.3694,1800';

const datos = (nieve, racha, tmin) => ({
  daily: {
    time: [diaMadrid()],
    temperature_2m_max: [2],
    temperature_2m_min: [tmin],
    snowfall_sum: [nieve],
    wind_gusts_10m_max: [racha],
  },
});

// ---------- aviso por correo ----------
const ENV_CORREO = { CORREO_DESTINO: 'operaciones@example.com', PERMITIR_PRUEBA_CORREO: 'true' };

// Lo que recibe "Preparar correo": la salida de "Validar IA", que (sin IA) es el parte tal cual
const respuestaCon = (nieve, racha, tmin, memoria = {}) =>
  ejecutarNodo('generar_parte.js', datos(nieve, racha, tmin), memoria);

// ---------- resumen redactado con IA ----------
const ENV_IA = { ANTHROPIC_CONFIGURADA: 'true' };

// Parte con fecha fija y futura (domingo 29 de noviembre de 2037) para que la comprobacion de cifras no dependa del dia
const parteFijo = (nieve, racha, tmin) => ejecutarNodo('generar_parte.js', {
  daily: { time: ['2037-11-29'], temperature_2m_max: [2], temperature_2m_min: [tmin], snowfall_sum: [nieve], wind_gusts_10m_max: [racha] },
});

const prepararIa = (parte, memoria = {}, env = ENV_IA) => ejecutarNodo('preparar_ia.js', parte, memoria, { env });

const respuestaApi = (salida, extra = {}) => ({
  model: 'claude-opus-5-5', stop_reason: 'end_turn',
  content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: typeof salida === 'string' ? salida : JSON.stringify(salida) }],
  ...extra,
});

const validarIa = (prep, respuesta, memoria = {}) => ejecutarNodo('validar_ia.js', respuesta, memoria, { nodos: { 'Preparar IA': prep } });

const TRANQUILO = {
  titular: 'Domingo 29 tranquilo en Formigal-Panticosa',
  resumen: 'Mínima de -3 grados, máxima de 2 y rachas de 30 km/h. Sin nieve nueva.',
  nivel: 'tranquilo',
  recomendaciones: ['Buen día para esquiar: revisa el estado de las pistas antes de salir.'],
};

const motivoCon = (parte, respuesta) => validarIa(prepararIa(parte), respuesta).ia.motivo;

// ---------- IA local con Ollama ----------
const ENV_OLLAMA = { IA_PROVEEDOR: 'ollama' };

const respuestaOllama = (salida, extra = {}) => ({
  model: 'qwen2.5:3b', done: true, done_reason: 'stop',
  message: { role: 'assistant', content: typeof salida === 'string' ? salida : JSON.stringify(salida) },
  ...extra,
});

// Open-Meteo con past_days: dias anteriores + hoy + futuros
const conPasados = () => ({
  daily: {
    time: [diaMadrid(-2), diaMadrid(-1), diaMadrid(0), diaMadrid(1)],
    temperature_2m_max: [1, 2, 3, 4], temperature_2m_min: [-5, -12, -3, -2],
    snowfall_sum: [20, 0, 0, 0], wind_gusts_10m_max: [30, 40, 80, 20],
  },
});

// ---------- pagina y JSON del historico ----------
const DIAS_HIST = [
  { fecha: '2026-11-28', tipo: 'estimado', tmin: -12.5, tmax: 1, nieve_cm: 15, racha_kmh: 40, alertas: ['NEVADA FUERTE (>= 10 cm)', 'FRÍO INTENSO (<= -10 °C)'] },
  { fecha: '2026-11-29', tipo: 'medido', tmin: -3, tmax: 4, nieve_cm: 0.4, racha_kmh: 75, alertas: ['VIENTO FUERTE: posible cierre de remontes (rachas >= 70 km/h)'] },
  { fecha: '2026-11-30', tipo: 'previsto', tmin: -2, tmax: 6, nieve_cm: 0, racha_kmh: 30, alertas: [] },
];

const historicoCon = (json, env = {}) => ejecutarNodo('generar_historico.js', json, {}, {
  nodos: { 'Configuracion historico': ejecutarNodo('configuracion.js', {}, {}, { env }) } });

// Dias reales de la estacion 9445L (Formigal, Sarrios), tal como los devuelve AEMET OpenData
const AEMET_REAL = [
  { fecha: '2026-11-15', indicativo: '9445L', nombre: 'FORMIGAL, SARRIOS', tmin: '2,2', tmax: '4,9', prec: '9,5' },                // sin racha (anemometro sin dato)
  { fecha: '2026-11-18', indicativo: '9445L', nombre: 'FORMIGAL, SARRIOS', tmin: '5,6', tmax: '9,9', racha: '22,5', prec: '27,5' }, // 22,5 m/s = 81 km/h
  { fecha: '2026-11-19', indicativo: '9445L', nombre: 'FORMIGAL, SARRIOS', tmin: '0,1', tmax: '9,6', racha: '18,1', prec: 'Ip' },   // Ip = inapreciable
];

const registroModelo = () => ['2026-11-15', '2026-11-18', '2026-11-19'].map(fecha => ({
  fecha, tipo: 'estimado', tmin: -1, tmax: 3, nieve_cm: 2, racha_kmh: 40, alertas: [] }));

const parteConRegistro = (registro = registroModelo()) => ({ estacion: 'Formigal-Panticosa', dias: [], registro });

const ENV_AEMET = { AEMET_CONFIGURADA: 'true' };

const combinar = (items, memoria = {}, parte = parteConRegistro()) => {
  const code = codigoNodo('combinar_aemet.js');
  const cfg = ejecutarNodo('configuracion.js', {}, {}, { env: ENV_AEMET });
  const $ = n => ({ Configuracion: { first: () => ({ json: cfg }) }, 'Generar parte': { first: () => ({ json: parte }) } }[n]);
  const out = new Function('$input', '$getWorkflowStaticData', '$', code)({ all: () => items.map(json => ({ json })) }, () => memoria, $);
  return out.length ? out[0].json : null;
};

const prepararAemet = (memoria, env = ENV_AEMET, parte = parteConRegistro()) =>
  ejecutarNodo('preparar_aemet.js', {}, memoria, { env, nodos: { 'Generar parte': parte } });

module.exports = {
  COMUN,
  codigoNodo,
  ejecutarNodo,
  diaMadrid,
  LUGAR_POR_DEFECTO,
  datos,
  ENV_CORREO,
  respuestaCon,
  ENV_IA,
  parteFijo,
  prepararIa,
  respuestaApi,
  validarIa,
  TRANQUILO,
  motivoCon,
  ENV_OLLAMA,
  respuestaOllama,
  conPasados,
  DIAS_HIST,
  historicoCon,
  AEMET_REAL,
  registroModelo,
  parteConRegistro,
  ENV_AEMET,
  combinar,
  prepararAemet,
};
