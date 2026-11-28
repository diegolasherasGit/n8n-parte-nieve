// Ejecutar: node --test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

function ejecutarNodo(nombre, json, memoria = {}) {
  const code = fs.readFileSync(path.join(__dirname, '..', 'src', nombre), 'utf8');
  const $input = { first: () => ({ json }) };
  const $getWorkflowStaticData = () => memoria;
  return new Function('$input', '$getWorkflowStaticData', code)($input, $getWorkflowStaticData)[0].json;
}

const diaMadrid = (offset = 0) =>
  new Date(Date.now() + offset * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });

const datos = (nieve, racha, tmin) => ({
  daily: {
    time: [diaMadrid()],
    temperature_2m_max: [2],
    temperature_2m_min: [tmin],
    snowfall_sum: [nieve],
    wind_gusts_10m_max: [racha],
  },
});

test('dia tranquilo: sin alertas', () => {
  const r = ejecutarNodo('generar_parte.js', datos(0, 30, -3));
  assert.strictEqual(r.hayAlertas, false);
  assert.deepStrictEqual(r.dias[0].alertas, []);
});

test('nevada fuerte (>= 10 cm)', () => {
  const r = ejecutarNodo('generar_parte.js', datos(10, 30, -3));
  assert.strictEqual(r.hayAlertas, true);
  assert.ok(r.dias[0].alertas[0].startsWith('NEVADA'));
});

test('viento fuerte (>= 70 km/h)', () => {
  const r = ejecutarNodo('generar_parte.js', datos(0, 70, -3));
  assert.ok(r.dias[0].alertas.some(a => a.startsWith('VIENTO')));
});

test('frio intenso (<= -10 C)', () => {
  const r = ejecutarNodo('generar_parte.js', datos(0, 30, -10));
  assert.ok(r.dias[0].alertas.some(a => a.startsWith('FRIO')));
});

test('limites: 9 cm, 69 km/h y -9 C no disparan alerta', () => {
  const r = ejecutarNodo('generar_parte.js', datos(9, 69, -9));
  assert.strictEqual(r.hayAlertas, false);
});

test('varias alertas el mismo dia', () => {
  const r = ejecutarNodo('generar_parte.js', datos(14, 85, -12));
  assert.strictEqual(r.dias[0].alertas.length, 3);
});

test('el HTML se genera y marca las alertas', () => {
  const parte = ejecutarNodo('generar_parte.js', datos(14, 85, -12));
  const h = ejecutarNodo('generar_respuesta.js', parte).html;
  assert.ok(h.includes('HAY ALERTAS'));
  assert.ok(h.includes('Formigal-Panticosa'));
});

test('si la API responde, guarda el dato y lo marca en directo', () => {
  const memoria = {};
  const r = ejecutarNodo('generar_parte.js', datos(5, 30, -3), memoria);
  assert.strictEqual(r.origen, 'en directo');
  assert.ok(memoria.ultimo);
});

test('si la API falla, usa el ultimo dato guardado', () => {
  const memoria = {};
  ejecutarNodo('generar_parte.js', datos(14, 85, -12), memoria);
  const r = ejecutarNodo('generar_parte.js', { error: 'timeout' }, memoria);
  assert.ok(r.origen.startsWith('ultimo dato conocido'));
  assert.strictEqual(r.hayAlertas, true);
});

test('si la API falla y no hay datos guardados, avisa con un error claro', () => {
  assert.throws(() => ejecutarNodo('generar_parte.js', { error: 'timeout' }, {}), /no hay datos guardados/);
});

test('calidad de datos: valores imposibles se rechazan y se usa el ultimo dato valido', () => {
  const memoria = {};
  ejecutarNodo('generar_parte.js', datos(5, 30, -3), memoria);
  const r = ejecutarNodo('generar_parte.js', datos(5, 30, -99), memoria); // -99 C no es plausible
  assert.ok(r.origen.includes('no validos'));
  assert.strictEqual(r.dias[0].tmin, -3);
});

test('calidad de datos: series de distinta longitud se rechazan', () => {
  const memoria = {};
  ejecutarNodo('generar_parte.js', datos(5, 30, -3), memoria);
  const malos = datos(5, 30, -3);
  malos.daily.snowfall_sum = [];
  const r = ejecutarNodo('generar_parte.js', malos, memoria);
  assert.ok(r.origen.includes('no validos'));
});

test('calidad de datos: valores nulos se rechazan', () => {
  const memoria = {};
  ejecutarNodo('generar_parte.js', datos(5, 30, -3), memoria);
  const r = ejecutarNodo('generar_parte.js', datos(null, 30, -3), memoria);
  assert.ok(r.origen.includes('no validos'));
});

test('dato guardado viejo: quita los dias pasados y lo marca como caducado', () => {
  const memoria = {
    ultimo: {
      actualizado: new Date(Date.now() - 3 * 86400000).toISOString(),
      daily: {
        time: [diaMadrid(-2), diaMadrid(-1), diaMadrid(0)],
        temperature_2m_max: [2, 2, 2],
        temperature_2m_min: [-3, -3, -3],
        snowfall_sum: [20, 0, 0],
        wind_gusts_10m_max: [30, 30, 30],
      },
    },
  };
  const r = ejecutarNodo('generar_parte.js', { error: 'timeout' }, memoria);
  assert.strictEqual(r.caducado, true);
  assert.deepStrictEqual(r.dias.map(x => x.fecha), [diaMadrid(0)]);
  assert.strictEqual(r.hayAlertas, false); // la nevada de hace 2 dias ya no cuenta
  const h = ejecutarNodo('generar_respuesta.js', r).html;
  assert.ok(h.includes('mas de 24 horas'));
});

test('dato guardado reciente: no se marca como caducado', () => {
  const memoria = {};
  ejecutarNodo('generar_parte.js', datos(5, 30, -3), memoria);
  const r = ejecutarNodo('generar_parte.js', { error: 'timeout' }, memoria);
  assert.strictEqual(r.caducado, false);
  assert.strictEqual(r.dias.length, 1);
});

test('dato en directo: nunca se marca como caducado ni se filtra', () => {
  const r = ejecutarNodo('generar_parte.js', datos(5, 30, -3));
  assert.strictEqual(r.caducado, false);
  assert.strictEqual(r.dias.length, 1);
});

test('dato guardado sin dias vigentes: la pagina lo indica', () => {
  const memoria = {
    ultimo: {
      actualizado: new Date(Date.now() - 5 * 86400000).toISOString(),
      daily: { time: [diaMadrid(-5)], temperature_2m_max: [2], temperature_2m_min: [-3], snowfall_sum: [0], wind_gusts_10m_max: [30] },
    },
  };
  const r = ejecutarNodo('generar_parte.js', { error: 'timeout' }, memoria);
  assert.deepStrictEqual(r.dias, []);
  const h = ejecutarNodo('generar_respuesta.js', r).html;
  assert.ok(h.includes('No hay prevision vigente'));
});

test('sin datos (error del nodo anterior): pagina de aviso en vez de error 500', () => {
  const h = ejecutarNodo('generar_respuesta.js', { error: 'Open-Meteo no responde y todavia no hay datos guardados' });
  assert.strictEqual(h.sinDatos, true);
  assert.ok(h.html.includes('Parte de nieve no disponible'));
  assert.ok(h.html.includes('no hay datos guardados'));
});

test('el HTML escapa el contenido', () => {
  const h = ejecutarNodo('generar_respuesta.js', { error: '<script>alert(1)</script>' }).html;
  assert.ok(!h.includes('<script>'));
  assert.ok(h.includes('&lt;script&gt;'));
});

test('workflow: una sola cadena para los tres disparadores', () => {
  const wf = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'workflow_parte_nieve.json'), 'utf8'));
  const nodo = n => wf.nodes.find(x => x.name === n);
  const siguiente = n => wf.connections[n].main[0].map(c => c.node);
  for (const t of ['Cada dia 07:30', 'Webhook JSON', 'Webhook pagina web']) assert.deepStrictEqual(siguiente(t), ['Open-Meteo API']);
  assert.deepStrictEqual(siguiente('Open-Meteo API'), ['Generar parte']);
  assert.deepStrictEqual(siguiente('Generar parte'), ['Generar respuesta']);
  assert.deepStrictEqual(siguiente('Generar respuesta'), ['Responder']);
  assert.strictEqual(wf.nodes.filter(x => x.type === 'n8n-nodes-base.httpRequest').length, 1);
  for (const w of ['Webhook JSON', 'Webhook pagina web']) {
    assert.ok(nodo(w).webhookId);
    assert.strictEqual(nodo(w).parameters.responseMode, 'responseNode');
  }
  assert.strictEqual(nodo('Generar parte').onError, 'continueRegularOutput');
  const r = nodo('Responder').parameters;
  assert.match(r.options.responseCode, /sinDatos \? 503 : 200/);
  assert.match(r.responseBody, /Webhook pagina web'\)\.isExecuted \? \$json\.html : JSON\.stringify\(\$json\.parte/);
});

test('el aviso no muestra la referencia de linea que anade n8n', () => {
  const h = ejecutarNodo('generar_respuesta.js', { error: 'Open-Meteo no responde y todavia no hay datos guardados [line 26]' }).html;
  assert.ok(h.includes('no hay datos guardados</p>'));
  assert.ok(!h.includes('[line'));
});

test('respuesta: incluye el parte para el JSON y la pagina web', () => {
  const parte = ejecutarNodo('generar_parte.js', datos(0, 30, -3));
  const r = ejecutarNodo('generar_respuesta.js', parte);
  assert.strictEqual(r.sinDatos, false);
  assert.deepStrictEqual(r.parte, parte);
  assert.ok(r.html.includes('<!doctype html>'));
});

test('respuesta: sin datos, el JSON lleva el error sin la referencia de linea', () => {
  const r = ejecutarNodo('generar_respuesta.js', { error: 'Open-Meteo no responde y todavia no hay datos guardados [line 30]' });
  assert.deepStrictEqual(r.parte, { error: 'Open-Meteo no responde y todavia no hay datos guardados' });
});
