// Ejecutar: node --test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

// Ejecuta el codigo de un nodo Code fuera de n8n, simulando $input, $env, $() y el static data.
// programado / prueba: simula que el flujo lo ha lanzado "Cada dia 07:30" o "Webhook probar correo".
// Devuelve el json del primer item, o null si el nodo no devuelve ninguno.
function ejecutarNodo(nombre, json, memoria = {}, { env = {}, cfg, programado = false, prueba = false } = {}) {
  const code = fs.readFileSync(path.join(__dirname, '..', 'src', nombre), 'utf8');
  const $input = { first: () => ({ json }) };
  const $getWorkflowStaticData = () => memoria;
  const config = cfg || (nombre === 'configuracion.js' ? null : ejecutarNodo('configuracion.js', {}, {}, { env }));
  const $ = nodo => {
    if (nodo === 'Configuracion') return { first: () => ({ json: config }) };
    if (nodo === 'Cada dia 07:30') return { isExecuted: programado };
    if (nodo === 'Webhook probar correo') return { isExecuted: prueba };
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
  assert.ok(r.dias[0].alertas.some(a => a.startsWith('FRÍO')));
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
  assert.ok(r.origen.startsWith('último dato conocido'));
  assert.strictEqual(r.hayAlertas, true);
});

test('si la API falla y no hay datos guardados, avisa con un error claro', () => {
  assert.throws(() => ejecutarNodo('generar_parte.js', { error: 'timeout' }, {}), /no hay datos guardados/);
});

test('calidad de datos: valores imposibles se rechazan y se usa el ultimo dato valido', () => {
  const memoria = {};
  ejecutarNodo('generar_parte.js', datos(5, 30, -3), memoria);
  const r = ejecutarNodo('generar_parte.js', datos(5, 30, -99), memoria); // -99 C no es plausible
  assert.ok(r.origen.includes('no válidos'));
  assert.strictEqual(r.dias[0].tmin, -3);
});

test('calidad de datos: series de distinta longitud se rechazan', () => {
  const memoria = {};
  ejecutarNodo('generar_parte.js', datos(5, 30, -3), memoria);
  const malos = datos(5, 30, -3);
  malos.daily.snowfall_sum = [];
  const r = ejecutarNodo('generar_parte.js', malos, memoria);
  assert.ok(r.origen.includes('no válidos'));
});

test('calidad de datos: valores nulos se rechazan', () => {
  const memoria = {};
  ejecutarNodo('generar_parte.js', datos(5, 30, -3), memoria);
  const r = ejecutarNodo('generar_parte.js', datos(null, 30, -3), memoria);
  assert.ok(r.origen.includes('no válidos'));
});

test('dato guardado viejo: quita los dias pasados y lo marca como caducado', () => {
  const memoria = {
    ultimo: {
      lugar: LUGAR_POR_DEFECTO,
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
  assert.ok(h.includes('más de 24 horas'));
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
      lugar: LUGAR_POR_DEFECTO,
      actualizado: new Date(Date.now() - 5 * 86400000).toISOString(),
      daily: { time: [diaMadrid(-5)], temperature_2m_max: [2], temperature_2m_min: [-3], snowfall_sum: [0], wind_gusts_10m_max: [30] },
    },
  };
  const r = ejecutarNodo('generar_parte.js', { error: 'timeout' }, memoria);
  assert.deepStrictEqual(r.dias, []);
  const h = ejecutarNodo('generar_respuesta.js', r).html;
  assert.ok(h.includes('No hay previsión vigente'));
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
  assert.strictEqual(wf.id, 'ParteNieveFormig'); // docker/init.sh lo importa y publica con este id
  for (const t of ['Cada dia 07:30', 'Webhook JSON', 'Webhook pagina web', 'Webhook probar correo']) assert.deepStrictEqual(siguiente(t), ['Configuracion']);
  assert.deepStrictEqual(siguiente('Configuracion'), ['Open-Meteo API']);
  assert.deepStrictEqual(siguiente('Open-Meteo API'), ['Generar parte']);
  assert.deepStrictEqual(siguiente('Generar parte'), ['Generar respuesta']);
  assert.deepStrictEqual(siguiente('Generar respuesta'), ['Responder', 'Preparar correo']);
  assert.deepStrictEqual(siguiente('Preparar correo'), ['Enviar correo']);
  const correo = nodo('Enviar correo');
  assert.strictEqual(correo.type, 'n8n-nodes-base.emailSend');
  assert.strictEqual(correo.parameters.toEmail, '={{ $json.para }}');
  assert.strictEqual(correo.parameters.options.appendAttribution, false);
  // La credencial la crea docker/init.sh con este id; en el flujo solo va la referencia, sin contrasena
  assert.deepStrictEqual(correo.credentials, { smtp: { id: 'SmtpParteNieve01', name: 'SMTP parte de nieve' } });
  assert.ok(!correo.disabled);
  // "Preparar correo" mas arriba que "Responder": n8n envia el correo antes de responder al webhook
  assert.ok(nodo('Preparar correo').position[1] < nodo('Responder').position[1]);
  const init = fs.readFileSync(path.join(__dirname, '..', 'docker', 'init.sh'), 'utf8');
  assert.ok(init.includes("id: 'SmtpParteNieve01'"));
  assert.strictEqual(wf.nodes.filter(x => x.type === 'n8n-nodes-base.httpRequest').length, 1);
  for (const w of ['Webhook JSON', 'Webhook pagina web', 'Webhook probar correo']) {
    assert.ok(nodo(w).webhookId);
    assert.strictEqual(nodo(w).parameters.responseMode, 'responseNode');
  }
  assert.strictEqual(nodo('Generar parte').onError, 'continueRegularOutput');
  const r = nodo('Responder').parameters;
  assert.match(r.options.responseCode, /sinDatos \? 503 : 200/);
  assert.ok(r.responseBody.startsWith("={{ $('Webhook pagina web').isExecuted ? $json.html : JSON.stringify($('Webhook probar correo').isExecuted ?"));
  assert.ok(r.responseBody.includes(': $json.parte, null, 2) }}'));
  // Las coordenadas salen de "Configuracion", no estan escritas en el nodo
  const q = Object.fromEntries(nodo('Open-Meteo API').parameters.queryParameters.parameters.map(p => [p.name, p.value]));
  assert.strictEqual(q.latitude, '={{ $json.latitud }}');
  // Sin timeout n8n espera hasta 5 minutos por intento
  assert.strictEqual(nodo('Open-Meteo API').parameters.options.timeout, 10000);
});

test('el aviso no muestra la referencia de linea que anade n8n', () => {
  const h = ejecutarNodo('generar_respuesta.js', { error: 'Open-Meteo no responde y todavia no hay datos guardados [line 26]' }).html;
  assert.ok(h.includes('no hay datos guardados</p>'));
  assert.ok(!h.includes('[line'));
});

test('configuracion: sin variables de entorno usa los valores por defecto', () => {
  const c = ejecutarNodo('configuracion.js', {});
  assert.strictEqual(c.estacion, 'Formigal-Panticosa');
  assert.deepStrictEqual([c.latitud, c.longitud, c.altitud], [42.7656, -0.3694, 1800]);
  assert.deepStrictEqual(c.umbrales, { nieve_cm: 10, racha_kmh: 70, frio_c: -10 });
});

test('configuracion: lee las variables de entorno', () => {
  const c = ejecutarNodo('configuracion.js', {}, {}, { env: { ESTACION: 'Cerler', LATITUD: '42.55', UMBRAL_NIEVE_CM: '20' } });
  assert.strictEqual(c.estacion, 'Cerler');
  assert.strictEqual(c.latitud, 42.55);
  assert.strictEqual(c.umbrales.nieve_cm, 20);
  assert.strictEqual(c.umbrales.racha_kmh, 70);
});

test('configuracion: un valor no numerico da un error claro', () => {
  assert.throws(() => ejecutarNodo('configuracion.js', {}, {}, { env: { UMBRAL_RACHA_KMH: 'setenta' } }), /UMBRAL_RACHA_KMH debe ser un número/);
});

test('configuracion: si n8n bloquea $env, usa los valores por defecto', () => {
  const code = fs.readFileSync(path.join(__dirname, '..', 'src', 'configuracion.js'), 'utf8');
  const bloqueado = new Proxy({}, { get() { throw new Error('access to env vars denied'); } });
  const c = new Function('$env', code.replace('$env || {}', '$env.ESTACION, $env'))(bloqueado)[0].json;
  assert.strictEqual(c.estacion, 'Formigal-Panticosa');
});

test('umbrales configurados: cambian cuando salta la alerta y el texto', () => {
  const env = { UMBRAL_NIEVE_CM: '20' };
  assert.strictEqual(ejecutarNodo('generar_parte.js', datos(15, 30, -3), {}, { env }).hayAlertas, false);
  const r = ejecutarNodo('generar_parte.js', datos(20, 30, -3), {}, { env });
  assert.deepStrictEqual(r.dias[0].alertas, ['NEVADA FUERTE (>= 20 cm)']);
});

test('el nombre de la estacion sale de la configuracion', () => {
  const r = ejecutarNodo('generar_parte.js', datos(0, 30, -3), {}, { env: { ESTACION: 'Cerler' } });
  assert.strictEqual(r.estacion, 'Cerler');
});

test('el dato guardado de otras coordenadas no se usa', () => {
  const memoria = {};
  ejecutarNodo('generar_parte.js', datos(5, 30, -3), memoria);
  assert.throws(() => ejecutarNodo('generar_parte.js', { error: 'timeout' }, memoria, { env: { LATITUD: '42.55' } }), /no hay datos guardados/);
});

test('respuesta: incluye el parte para el JSON y la pagina con fechas legibles', () => {
  const parte = ejecutarNodo('generar_parte.js', {
    daily: { time: ['2026-11-28'], temperature_2m_max: [2], temperature_2m_min: [-3], snowfall_sum: [0], wind_gusts_10m_max: [30] },
  });
  const r = ejecutarNodo('generar_respuesta.js', parte);
  assert.strictEqual(r.sinDatos, false);
  assert.deepStrictEqual(r.parte, parte);
  assert.ok(r.html.includes('sábado, 28 nov'));
  assert.ok(!r.html.includes(parte.actualizado)); // la hora ya no sale en formato ISO
});

test('respuesta: la hora de actualizacion se muestra en hora de Madrid', () => {
  const r = ejecutarNodo('generar_respuesta.js', {
    estacion: 'X', origen: 'en directo', actualizado: '2026-11-28T18:17:35.041Z', caducado: false, hayAlertas: false, dias: [],
  });
  assert.ok(r.html.includes('28 de noviembre a las 19:17'), r.html.match(/actualizado el [^<]*/)[0]);
});

test('respuesta: sin datos, el JSON lleva el error sin la referencia de linea', () => {
  const r = ejecutarNodo('generar_respuesta.js', { error: 'Open-Meteo no responde y todavía no hay datos guardados [line 30]' });
  assert.deepStrictEqual(r.parte, { error: 'Open-Meteo no responde y todavía no hay datos guardados' });
});

// ---------- aviso por correo ----------
const ENV_CORREO = { CORREO_DESTINO: 'operaciones@example.com', PERMITIR_PRUEBA_CORREO: 'true' };
const respuestaCon = (nieve, racha, tmin, memoria = {}) =>
  ejecutarNodo('generar_respuesta.js', ejecutarNodo('generar_parte.js', datos(nieve, racha, tmin), memoria));

test('correo: con alertas en la ejecucion diaria, prepara el aviso', () => {
  const c = ejecutarNodo('preparar_correo.js', respuestaCon(14, 85, -3), {}, { env: ENV_CORREO, programado: true });
  assert.strictEqual(c.para, 'operaciones@example.com');
  assert.strictEqual(c.de, 'operaciones@example.com'); // sin CORREO_REMITENTE se usa el destino
  assert.strictEqual(c.asunto, 'Parte de nieve Formigal-Panticosa: 2 alertas');
  assert.ok(c.texto.includes('NEVADA FUERTE') && c.texto.includes('VIENTO FUERTE'));
  assert.ok(c.html.includes('<li>NEVADA FUERTE (&gt;= 10 cm)</li>'));
});

test('correo: una sola alerta, asunto en singular', () => {
  const c = ejecutarNodo('preparar_correo.js', respuestaCon(14, 30, -3), {}, { env: ENV_CORREO, programado: true });
  assert.strictEqual(c.asunto, 'Parte de nieve Formigal-Panticosa: 1 alerta');
});

test('correo: remitente configurable', () => {
  const env = { ...ENV_CORREO, CORREO_REMITENTE: 'Parte de nieve <avisos@example.com>' };
  const c = ejecutarNodo('preparar_correo.js', respuestaCon(14, 30, -3), {}, { env, programado: true });
  assert.strictEqual(c.de, 'Parte de nieve <avisos@example.com>');
});

test('correo: sin alertas no se envia', () => {
  assert.strictEqual(ejecutarNodo('preparar_correo.js', respuestaCon(0, 30, -3), {}, { env: ENV_CORREO, programado: true }), null);
});

test('correo: las visitas a los webhooks nunca envian correo', () => {
  assert.strictEqual(ejecutarNodo('preparar_correo.js', respuestaCon(14, 85, -12), {}, { env: ENV_CORREO, programado: false }), null);
});

test('correo: sin destinatario configurado no se envia', () => {
  assert.strictEqual(ejecutarNodo('preparar_correo.js', respuestaCon(14, 85, -12), {}, { programado: true }), null);
});

test('correo: sin datos (API caida y sin respaldo) no se envia', () => {
  const sinDatos = ejecutarNodo('generar_respuesta.js', { error: 'Open-Meteo no responde y todavía no hay datos guardados' });
  assert.strictEqual(ejecutarNodo('preparar_correo.js', sinDatos, {}, { env: ENV_CORREO, programado: true }), null);
});

test('correo: con datos de respaldo caducados, el aviso lo indica', () => {
  const memoria = {
    ultimo: {
      lugar: LUGAR_POR_DEFECTO,
      actualizado: new Date(Date.now() - 2 * 86400000).toISOString(),
      daily: { time: [diaMadrid()], temperature_2m_max: [2], temperature_2m_min: [-3], snowfall_sum: [15], wind_gusts_10m_max: [30] },
    },
  };
  const resp = ejecutarNodo('generar_respuesta.js', ejecutarNodo('generar_parte.js', { error: 'timeout' }, memoria));
  const c = ejecutarNodo('preparar_correo.js', resp, {}, { env: ENV_CORREO, programado: true });
  assert.ok(c.texto.includes('Datos de respaldo: último dato conocido (la API no respondió).'));
  assert.ok(c.texto.includes('más de 24 horas'));
});

test('configuracion: correo vacio por defecto', () => {
  assert.deepStrictEqual(ejecutarNodo('configuracion.js', {}).correo, { destino: '', remitente: '', permitirPrueba: false });
});

test('correo: las fechas se escriben como en la web', () => {
  const resp = ejecutarNodo('generar_respuesta.js', ejecutarNodo('generar_parte.js', {
    daily: { time: ['2026-11-29'], temperature_2m_max: [2], temperature_2m_min: [-3], snowfall_sum: [15], wind_gusts_10m_max: [30] },
  }));
  const c = ejecutarNodo('preparar_correo.js', resp, {}, { env: ENV_CORREO, programado: true });
  assert.ok(c.texto.includes('Domingo, 29 nov:'));
  assert.ok(c.html.includes('>Domingo, 29 nov</h3>'));
  // La prevision completa tambien con fechas legibles, sin el formato AAAA-MM-DD
  assert.ok(c.texto.includes('Domingo, 29 nov: -3 / 2 °C, nieve 15 cm, rachas 30 km/h (ALERTA)'));
  assert.ok(c.html.includes('<td style="padding:4px 12px 4px 0">Domingo, 29 nov</td>'));
  assert.ok(!c.texto.includes('2026-11-29') && !c.html.includes('2026-11-29'));
});

test('correo de prueba: se envia aunque no haya alertas, marcado como prueba', () => {
  const c = ejecutarNodo('preparar_correo.js', respuestaCon(0, 30, -3), {}, { env: ENV_CORREO, prueba: true });
  assert.strictEqual(c.asunto, '[Prueba] Parte de nieve Formigal-Panticosa: sin alertas');
  assert.ok(c.texto.includes('Sin alertas en los próximos días.'));
  assert.ok(c.texto.includes('Correo de prueba'));
});

test('correo de prueba: con alertas, las incluye', () => {
  const c = ejecutarNodo('preparar_correo.js', respuestaCon(14, 30, -3), {}, { env: ENV_CORREO, prueba: true });
  assert.strictEqual(c.asunto, '[Prueba] Parte de nieve Formigal-Panticosa: 1 alerta');
  assert.ok(c.html.includes('NEVADA FUERTE'));
});

test('correo de prueba: sin destinatario o sin datos no se envia', () => {
  assert.strictEqual(ejecutarNodo('preparar_correo.js', respuestaCon(0, 30, -3), {}, { prueba: true }), null);
  const sinDatos = ejecutarNodo('generar_respuesta.js', { error: 'x' });
  assert.strictEqual(ejecutarNodo('preparar_correo.js', sinDatos, {}, { env: ENV_CORREO, prueba: true }), null);
});

test('correo de prueba: desactivado salvo que PERMITIR_PRUEBA_CORREO=true', () => {
  const env = { CORREO_DESTINO: 'operaciones@example.com' };
  assert.strictEqual(ejecutarNodo('preparar_correo.js', respuestaCon(14, 85, -12), {}, { env, prueba: true }), null);
  assert.strictEqual(ejecutarNodo('preparar_correo.js', respuestaCon(14, 85, -12), {}, { env: { ...env, PERMITIR_PRUEBA_CORREO: 'false' }, prueba: true }), null);
  // La ejecucion diaria no depende de esta variable
  assert.ok(ejecutarNodo('preparar_correo.js', respuestaCon(14, 85, -12), {}, { env, programado: true }));
});

test('datos de respaldo sin coordenadas: no se usan', () => {
  const memoria = { ultimo: { actualizado: new Date().toISOString(), daily: datos(5, 30, -3).daily } };
  assert.throws(() => ejecutarNodo('generar_parte.js', { error: 'timeout' }, memoria), /no hay datos guardados/);
});
