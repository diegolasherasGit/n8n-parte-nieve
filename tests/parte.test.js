// Ejecutar: node --test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

// Ejecuta el codigo de un nodo Code fuera de n8n, simulando $input, $env, $() y el static data.
// programado / prueba: simula que el flujo lo ha lanzado "Cada dia 07:30" o "Webhook probar correo".
// Devuelve el json del primer item, o null si el nodo no devuelve ninguno.
// nodos: salida de otros nodos que el codigo lee con $('Nombre').first().json
// Igual que build_workflow.js: cada nodo lleva delante src/comun.js
const COMUN = fs.readFileSync(path.join(__dirname, '..', 'src', 'comun.js'), 'utf8');
const codigoNodo = nombre => `${COMUN}\n${fs.readFileSync(path.join(__dirname, '..', 'src', nombre), 'utf8')}`;
function ejecutarNodo(nombre, json, memoria = {}, { env = {}, cfg, programado = false, prueba = false, nodos = {} } = {}) {
  const code = codigoNodo(nombre);
  const $input = { first: () => ({ json }) };
  const $getWorkflowStaticData = () => memoria;
  const config = cfg || (nombre === 'configuracion.js' ? null : ejecutarNodo('configuracion.js', {}, {}, { env }));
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
  assert.deepStrictEqual(siguiente('Generar parte'), ['Preparar IA']);
  assert.deepStrictEqual(siguiente('Preparar IA'), ['Generar respuesta']);
  // Responder antes que la IA: la pagina no espera a que la IA termine
  assert.deepStrictEqual(siguiente('Generar respuesta'), ['Responder', 'Preparar historico', '¿Llamar a la IA?']);
  // n8n ejecuta las ramas de arriba a abajo: primero responde, luego guarda el historico, luego la IA
  assert.ok(nodo('Responder').position[1] < nodo('Preparar historico').position[1]);
  assert.ok(nodo('Preparar historico').position[1] < nodo('¿Llamar a la IA?').position[1]);
  assert.deepStrictEqual(siguiente('Preparar historico'), ['Guardar historico']);
  const ramas = n => wf.connections[n].main.map(r => r.map(c => c.node));
  assert.deepStrictEqual(ramas('¿Llamar a la IA?'), [['¿Claude u Ollama?'], ['Validar IA']]);
  assert.deepStrictEqual(ramas('¿Claude u Ollama?'), [['Claude API'], ['Ollama local']]);
  assert.deepStrictEqual(siguiente('Claude API'), ['Validar IA']);
  assert.deepStrictEqual(siguiente('Ollama local'), ['Validar IA']);
  // El correo va despues de la IA, asi lleva el resumen
  assert.deepStrictEqual(siguiente('Validar IA'), ['Preparar correo']);
  assert.deepStrictEqual(siguiente('Preparar correo'), ['Enviar correo']);
  // La rama de IA lee lo que preparo "Preparar IA" (su entrada es la salida de "Generar respuesta")
  assert.strictEqual(nodo('¿Llamar a la IA?').parameters.conditions.conditions[0].leftValue, "={{ $('Preparar IA').first().json.llamar }}");
  assert.strictEqual(nodo('Claude API').parameters.jsonBody, "={{ JSON.stringify($('Preparar IA').first().json.peticion) }}");
  const correo = nodo('Enviar correo');
  assert.strictEqual(correo.type, 'n8n-nodes-base.emailSend');
  assert.strictEqual(correo.parameters.toEmail, '={{ $json.para }}');
  assert.strictEqual(correo.parameters.options.appendAttribution, false);
  // La credencial la crea docker/init.sh con este id; en el flujo solo va la referencia, sin contrasena
  assert.deepStrictEqual(correo.credentials, { smtp: { id: 'SmtpParteNieve01', name: 'SMTP parte de nieve' } });
  assert.ok(!correo.disabled);
  const init = fs.readFileSync(path.join(__dirname, '..', 'docker', 'init.sh'), 'utf8');
  assert.ok(init.includes("id: 'SmtpParteNieve01'"));
  // Una sola llamada a Open-Meteo para todos los disparadores (el otro nodo HTTP es el de Claude)
  assert.strictEqual(wf.nodes.filter(x => x.type === 'n8n-nodes-base.httpRequest' && x.parameters.url.includes('open-meteo')).length, 1);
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
    daily: { time: ['2037-11-28'], temperature_2m_max: [2], temperature_2m_min: [-3], snowfall_sum: [0], wind_gusts_10m_max: [30] },
  });
  const r = ejecutarNodo('generar_respuesta.js', parte);
  assert.strictEqual(r.sinDatos, false);
  const { registro, ...publico } = parte;
  assert.ok(Array.isArray(registro));
  assert.deepStrictEqual(r.parte, publico); // el registro del historico no sale en el JSON publico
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
// Lo que recibe "Preparar correo": la salida de "Validar IA", que (sin IA) es el parte tal cual
const respuestaCon = (nieve, racha, tmin, memoria = {}) =>
  ejecutarNodo('generar_parte.js', datos(nieve, racha, tmin), memoria);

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
  const sinDatos = { error: 'Open-Meteo no responde y todavía no hay datos guardados' };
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
  const resp = ejecutarNodo('generar_parte.js', { error: 'timeout' }, memoria);
  const c = ejecutarNodo('preparar_correo.js', resp, {}, { env: ENV_CORREO, programado: true });
  assert.ok(c.texto.includes('Datos de respaldo: último dato conocido (la API no respondió).'));
  assert.ok(c.texto.includes('más de 24 horas'));
});

test('configuracion: correo vacio por defecto', () => {
  assert.deepStrictEqual(ejecutarNodo('configuracion.js', {}).correo, { destino: '', remitente: '', permitirPrueba: false });
});

test('correo: las fechas se escriben como en la web', () => {
  const resp = ejecutarNodo('generar_parte.js', {
    daily: { time: ['2037-11-29'], temperature_2m_max: [2], temperature_2m_min: [-3], snowfall_sum: [15], wind_gusts_10m_max: [30] },
  });
  const c = ejecutarNodo('preparar_correo.js', resp, {}, { env: ENV_CORREO, programado: true });
  assert.ok(c.texto.includes('Domingo, 29 nov:'));
  assert.ok(c.html.includes('>Domingo, 29 nov</h3>'));
  // La prevision completa tambien con fechas legibles, sin el formato AAAA-MM-DD
  assert.ok(c.texto.includes('Domingo, 29 nov: -3 / 2 °C, nieve 15 cm, rachas 30 km/h (ALERTA)'));
  assert.ok(c.html.includes('<td style="padding:4px 12px 4px 0">Domingo, 29 nov</td>'));
  assert.ok(!c.texto.includes('2037-11-29') && !c.html.includes('2037-11-29'));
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
  const sinDatos = { error: 'x' };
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

test('IA: sin clave no se llama a la API y el motivo lo dice', () => {
  const prep = prepararIa(parteFijo(0, 30, -3), {}, {});
  assert.strictEqual(prep.llamar, false);
  assert.deepStrictEqual(prep.ia, { disponible: false, motivo: 'no hay clave de la API de Anthropic (ANTHROPIC_API_KEY)' });
  const r = validarIa(prep, prep); // "Validar IA" recibe la salida de "Preparar IA"
  assert.strictEqual(r.ia.disponible, false);
  assert.strictEqual(r.dias.length, 1); // el parte sale entero
});

test('IA: con clave prepara una peticion con salida estructurada', () => {
  const prep = prepararIa(parteFijo(14, 85, -12));
  assert.strictEqual(prep.llamar, true);
  const q = prep.peticion;
  assert.strictEqual(q.model, 'claude-opus-5-5');
  assert.strictEqual(q.fallbacks, 'default');
  assert.strictEqual(q.output_config.effort, 'low');
  assert.strictEqual(q.output_config.format.type, 'json_schema');
  const esquema = q.output_config.format.schema;
  assert.deepStrictEqual(esquema.required, ['titular', 'resumen', 'nivel', 'recomendaciones']);
  assert.strictEqual(esquema.additionalProperties, false);
  assert.deepStrictEqual(esquema.properties.nivel.enum, ['tranquilo', 'precaucion', 'peligro']);
  const datos = JSON.parse(q.messages[0].content);
  assert.strictEqual(datos.dias[0].dia_semana, 'domingo');
  assert.strictEqual(datos.dias[0].alertas.length, 3);
  assert.strictEqual(datos.hay_alertas, true);
  assert.ok(!('thinking' in q), 'Opus 5.5: thinking se omite (adaptativo por defecto)');
});

test('IA: el modelo es configurable con IA_MODELO', () => {
  const prep = prepararIa(parteFijo(0, 30, -3), {}, { ...ENV_IA, IA_MODELO: 'claude-sonnet-5-5' });
  assert.strictEqual(prep.peticion.model, 'claude-sonnet-5-5');
});

test('IA: si el parte no tiene datos (API del tiempo caida), no se llama', () => {
  const prep = prepararIa({ error: 'Open-Meteo no responde' });
  assert.strictEqual(prep.llamar, false);
  assert.deepStrictEqual(validarIa(prep, prep), { error: 'Open-Meteo no responde' });
});

test('IA: respuesta correcta -> resumen disponible y guardado', () => {
  const memoria = {};
  const prep = prepararIa(parteFijo(0, 30, -3), memoria);
  const r = validarIa(prep, respuestaApi(TRANQUILO), memoria);
  assert.strictEqual(r.ia.disponible, true);
  assert.strictEqual(r.ia.titular, TRANQUILO.titular);
  assert.strictEqual(r.ia.modelo, 'claude-opus-5-5');
  assert.strictEqual(r.dias.length, 1);
  assert.ok(memoria.ia && memoria.ia.resultado.disponible);
});

test('IA: mismos datos -> se reutiliza el texto guardado sin llamar a la API', () => {
  const memoria = {};
  validarIa(prepararIa(parteFijo(0, 30, -3), memoria), respuestaApi(TRANQUILO), memoria);
  const prep = prepararIa(parteFijo(0, 30, -3), memoria);
  assert.strictEqual(prep.llamar, false);
  assert.strictEqual(prep.ia.guardado, true);
  // Si cambian los datos, se vuelve a pedir
  assert.strictEqual(prepararIa(parteFijo(0, 35, -3), memoria).llamar, true);
});

const motivoCon = (parte, respuesta) => validarIa(prepararIa(parte), respuesta).ia.motivo;

test('IA: errores de la API -> el parte sale sin resumen y con el motivo', () => {
  const p = parteFijo(0, 30, -3);
  // Formato real de n8n (capturado con una clave falsa contra la API de verdad)
  const error401 = { error: { message: 'Authorization failed - please check your credentials', name: 'NodeApiError', description: 'invalid x-api-key',
    cause: { name: 'AxiosError', message: '401 - "{\\"type\\":\\"error\\",\\"error\\":{\\"type\\":\\"authentication_error\\",\\"message\\":\\"invalid x-api-key\\"}}"' } } };
  assert.strictEqual(motivoCon(p, error401), 'la clave de la API no es válida (HTTP 401)');
  assert.strictEqual(motivoCon(p, { error: { message: 'x', cause: { message: '429 - "{}"' } } }), 'se ha superado el límite de uso de la API o no queda crédito (HTTP 429)');
  assert.strictEqual(motivoCon(p, { error: { message: 'x', cause: { message: '503 - "{}"' } } }), 'la API de Anthropic no está disponible (HTTP 503)');
  assert.strictEqual(motivoCon(p, { error: { message: 'timeout of 30000ms exceeded' } }), 'la API de Anthropic tardó demasiado en responder');
  assert.strictEqual(motivoCon(p, { error: { message: 'algo raro' } }), 'la API de Anthropic no respondió correctamente');
  assert.strictEqual(motivoCon(p, respuestaApi(TRANQUILO, { stop_reason: 'refusal' })), 'el modelo rechazó la petición');
  assert.strictEqual(motivoCon(p, respuestaApi(TRANQUILO, { stop_reason: 'max_tokens' })), 'la respuesta llegó cortada (max_tokens)');
});

test('IA: formato incorrecto -> se rechaza', () => {
  const p = parteFijo(0, 30, -3);
  assert.strictEqual(motivoCon(p, respuestaApi('esto no es json')), 'la respuesta no es un JSON válido');
  assert.match(motivoCon(p, respuestaApi({ ...TRANQUILO, titular: '' })), /titular vacío/);
  assert.match(motivoCon(p, respuestaApi({ ...TRANQUILO, titular: 'x'.repeat(121) })), /demasiado largo/);
  assert.match(motivoCon(p, respuestaApi({ ...TRANQUILO, nivel: 'regular' })), /nivel desconocido/);
  assert.match(motivoCon(p, respuestaApi({ ...TRANQUILO, recomendaciones: [] })), /recomendaciones no válidas/);
  assert.match(motivoCon(p, respuestaApi({ ...TRANQUILO, recomendaciones: ['a', 'b', 'c', 'd'] })), /recomendaciones no válidas/);
  assert.match(motivoCon(p, respuestaApi({ ...TRANQUILO, extra: 'x' })), /campos inesperados: extra/);
});

test('IA: el nivel tiene que cuadrar con las alertas del sistema', () => {
  assert.strictEqual(motivoCon(parteFijo(14, 30, -3), respuestaApi({ ...TRANQUILO, titular: 'Nevada', resumen: 'Llegan 14 cm.' })), 'el texto dice "tranquilo" pero hay alertas');
  assert.strictEqual(motivoCon(parteFijo(0, 30, -3), respuestaApi({ ...TRANQUILO, nivel: 'peligro' })), 'el texto avisa de un peligro, pero no hay alertas');
});

test('IA: cifras inventadas -> se rechaza; las de los datos se aceptan', () => {
  const p = parteFijo(0, 30, -3);
  assert.strictEqual(motivoCon(p, respuestaApi({ ...TRANQUILO, resumen: 'Rachas de 45 km/h y 20 cm de nieve.' })), 'el texto incluye cifras que no están en los datos (45, 20)');
  assert.match(motivoCon(p, respuestaApi({ ...TRANQUILO, recomendaciones: ['Llega antes de las 9.'] })), /\(9\)/);
  // Valores, sus redondeos y valores absolutos, umbrales y el dia del mes estan permitidos
  const ok = validarIa(prepararIa(parteFijo(0, 30.4, -3.6)), respuestaApi({
    ...TRANQUILO, titular: 'Domingo 29 tranquilo', resumen: 'Mínima de 3,6 grados bajo cero (unos 4), rachas de 30 km/h, lejos del umbral de 70.',
  }));
  assert.strictEqual(ok.ia.disponible, true, ok.ia.motivo);
});

test('IA: la pagina muestra el resumen (escapado) o el motivo si no esta disponible', () => {
  const conIa = validarIa(prepararIa(parteFijo(0, 30, -3)), respuestaApi({ ...TRANQUILO, titular: 'Día <b>tranquilo</b>' }));
  const h = ejecutarNodo('generar_respuesta.js', conIa).html;
  assert.ok(h.includes('Resumen redactado con IA'));
  assert.ok(h.includes('Día &lt;b&gt;tranquilo&lt;/b&gt;'));
  assert.ok(h.includes('Redactado por claude-opus-5-5'));
  const sinIa = validarIa(prepararIa(parteFijo(0, 30, -3), {}, {}), prepararIa(parteFijo(0, 30, -3), {}, {}));
  const h2 = ejecutarNodo('generar_respuesta.js', sinIa);
  assert.ok(h2.html.includes('Resumen con IA no disponible: no hay clave'));
  assert.strictEqual(h2.parte.ia.disponible, false); // tambien en el JSON
});

test('IA: el correo incluye el resumen cuando lo hay', () => {
  const conIa = validarIa(prepararIa(parteFijo(14, 30, -3)), respuestaApi({
    titular: 'Nevada fuerte el domingo 29', resumen: 'Se esperan 14 cm de nieve.', nivel: 'precaucion', recomendaciones: ['Lleva cadenas.'],
  }));
  assert.strictEqual(conIa.ia.disponible, true, conIa.ia.motivo);
  const c = ejecutarNodo('preparar_correo.js', conIa, {}, { env: ENV_CORREO, programado: true });
  assert.ok(c.texto.includes('Resumen (redactado con IA): Nevada fuerte el domingo 29'));
  assert.ok(c.html.includes('Lleva cadenas.'));
});

test('IA: el nodo Claude API y la clave', () => {
  const wf = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'workflow_parte_nieve.json'), 'utf8'));
  const n = wf.nodes.find(x => x.name === 'Claude API');
  assert.strictEqual(n.parameters.url, 'https://api.anthropic.com/v1/messages');
  assert.strictEqual(n.parameters.nodeCredentialType, 'anthropicApi');
  assert.deepStrictEqual(n.credentials, { anthropicApi: { id: 'AnthropicParte01', name: 'Anthropic parte de nieve' } });
  const cab = Object.fromEntries(n.parameters.headerParameters.parameters.map(h => [h.name, h.value]));
  assert.strictEqual(cab['anthropic-version'], '2026-10-21');
  assert.strictEqual(cab['anthropic-beta'], 'server-side-fallback-2026-07-01');
  assert.strictEqual(n.onError, 'continueRegularOutput');
  assert.strictEqual(n.parameters.options.timeout, 30000);
  assert.ok(!n.retryOnFail, 'sin reintentos: el peor caso son 30 s, no 60+');
  // La clave nunca esta en el flujo ni llega al servicio n8n: solo n8n-init la recibe
  assert.ok(!fs.readFileSync(path.join(__dirname, '..', 'workflow_parte_nieve.json'), 'utf8').includes('sk-ant'));
  const compose = fs.readFileSync(path.join(__dirname, '..', 'docker-compose.yml'), 'utf8');
  assert.ok(compose.includes('ANTHROPIC_CONFIGURADA=${ANTHROPIC_API_KEY:+true}'));
  assert.strictEqual(compose.match(/ANTHROPIC_API_KEY=/g).length, 1, 'la clave solo se pasa a n8n-init');
  assert.ok(fs.readFileSync(path.join(__dirname, '..', 'docker', 'init.sh'), 'utf8').includes("id: 'AnthropicParte01'"));
});

// ---------- IA local con Ollama ----------
const ENV_OLLAMA = { IA_PROVEEDOR: 'ollama' };
const respuestaOllama = (salida, extra = {}) => ({
  model: 'qwen2.5:3b', done: true, done_reason: 'stop',
  message: { role: 'assistant', content: typeof salida === 'string' ? salida : JSON.stringify(salida) },
  ...extra,
});

test('Ollama: no necesita clave y prepara la peticion con el esquema en "format"', () => {
  const prep = prepararIa(parteFijo(0, 30, -3), {}, ENV_OLLAMA);
  assert.strictEqual(prep.llamar, true);
  assert.strictEqual(prep.proveedor, 'ollama');
  assert.strictEqual(prep.url, 'http://ollama:11434/api/chat');
  const q = prep.peticion;
  assert.strictEqual(q.model, 'qwen2.5:3b');
  assert.strictEqual(q.stream, false);
  assert.deepStrictEqual(q.format.required, ['titular', 'resumen', 'nivel', 'recomendaciones']);
  assert.strictEqual(q.messages[0].role, 'system');
  // Mismas instrucciones que para Claude
  const claude = prepararIa(parteFijo(0, 30, -3)).peticion;
  assert.strictEqual(q.messages[0].content, claude.system);
  assert.deepStrictEqual(q.format, claude.output_config.format.schema);
});

test('Ollama: modelo y direccion configurables', () => {
  const prep = prepararIa(parteFijo(0, 30, -3), {}, { ...ENV_OLLAMA, OLLAMA_MODELO: 'llama3.2:3b', OLLAMA_URL: 'http://localhost:11434' });
  assert.strictEqual(prep.peticion.model, 'llama3.2:3b');
  assert.strictEqual(prep.url, 'http://localhost:11434/api/chat');
});

test('configuracion: IA_PROVEEDOR desconocido da un error claro', () => {
  assert.throws(() => ejecutarNodo('configuracion.js', {}, {}, { env: { IA_PROVEEDOR: 'gpt' } }), /IA_PROVEEDOR debe ser "anthropic" u "ollama"/);
});

test('Ollama: respuesta correcta -> resumen disponible, marcado como local', () => {
  const r = validarIa(prepararIa(parteFijo(0, 30, -3), {}, ENV_OLLAMA), respuestaOllama(TRANQUILO));
  assert.strictEqual(r.ia.disponible, true, r.ia.motivo);
  assert.strictEqual(r.ia.modelo, 'qwen2.5:3b');
  assert.strictEqual(r.ia.proveedor, 'ollama');
  assert.ok(ejecutarNodo('generar_respuesta.js', r).html.includes('Redactado por qwen2.5:3b (modelo local, Ollama)'));
});

test('Ollama: las mismas validaciones que con Claude', () => {
  const prep = prepararIa(parteFijo(0, 30, -3), {}, ENV_OLLAMA);
  const motivo = resp => validarIa(prep, resp).ia.motivo;
  assert.strictEqual(motivo(respuestaOllama('no es json')), 'la respuesta no es un JSON válido');
  assert.match(motivo(respuestaOllama({ ...TRANQUILO, resumen: 'Rachas de 45 km/h.' })), /cifras que no están en los datos \(45\)/);
  assert.strictEqual(motivo(respuestaOllama({ ...TRANQUILO, nivel: 'peligro' })), 'el texto avisa de un peligro, pero no hay alertas');
  assert.strictEqual(motivo(respuestaOllama(TRANQUILO, { done_reason: 'length' })), 'la respuesta llegó cortada (límite de longitud)');
  assert.strictEqual(motivo({ model: 'x' }), 'respuesta inesperada de Ollama');
});

test('Ollama: errores de conexion, modelo no descargado y tiempo agotado', () => {
  const prep = prepararIa(parteFijo(0, 30, -3), {}, ENV_OLLAMA);
  const motivo = resp => validarIa(prep, resp).ia.motivo;
  assert.strictEqual(motivo({ error: { message: 'connect ECONNREFUSED 172.18.0.3:11434' } }), 'no se pudo conectar con Ollama (¿está arrancado el perfil ia-local?)');
  assert.strictEqual(motivo({ error: { message: 'getaddrinfo ENOTFOUND ollama' } }), 'no se pudo conectar con Ollama (¿está arrancado el perfil ia-local?)');
  assert.strictEqual(motivo({ error: { message: 'x', cause: { message: '404 - "{\\"error\\":\\"model not found\\"}"' } } }), 'el modelo no está descargado en Ollama (HTTP 404)');
  assert.strictEqual(motivo({ error: { message: 'timeout of 180000ms exceeded' } }), 'Ollama tardó demasiado en responder');
});

test('Ollama: el texto guardado de un proveedor no se reutiliza con el otro', () => {
  const memoria = {};
  validarIa(prepararIa(parteFijo(0, 30, -3), memoria, ENV_OLLAMA), respuestaOllama(TRANQUILO), memoria);
  assert.strictEqual(prepararIa(parteFijo(0, 30, -3), memoria, ENV_OLLAMA).llamar, false);
  assert.strictEqual(prepararIa(parteFijo(0, 30, -3), memoria, ENV_IA).llamar, true);
});

test('Ollama: nodo HTTP sin credencial y perfil opcional en docker-compose', () => {
  const wf = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'workflow_parte_nieve.json'), 'utf8'));
  const n = wf.nodes.find(x => x.name === 'Ollama local');
  assert.strictEqual(n.parameters.url, "={{ $('Preparar IA').first().json.url }}");
  assert.ok(!n.credentials);
  assert.strictEqual(n.onError, 'continueRegularOutput');
  const compose = fs.readFileSync(path.join(__dirname, '..', 'docker-compose.yml'), 'utf8');
  assert.strictEqual((compose.match(/profiles: \["ia-local"\]/g) || []).length, 2); // ollama y ollama-modelo
  assert.ok(!/image: ollama\/ollama:latest/.test(compose), 'version de Ollama fijada');
});

test('IA: el texto guardado depende tambien de las instrucciones y del esquema', () => {
  const prep = prepararIa(parteFijo(0, 30, -3));
  const clave = JSON.parse(prep.clave);
  assert.strictEqual(clave.sistema, prep.peticion.system);
  assert.deepStrictEqual(clave.esquema, prep.peticion.output_config.format.schema);
  // Un texto guardado con otras instrucciones no se reutiliza
  const memoria = { ia: { clave: JSON.stringify({ ...clave, sistema: 'instrucciones antiguas' }), resultado: { disponible: true } } };
  assert.strictEqual(prepararIa(parteFijo(0, 30, -3), memoria).llamar, true);
});

// ---------- la pagina no espera a la IA ----------
test('IA en preparacion: el parte sale ya, con el aviso, y la IA trabaja despues', () => {
  const prep = prepararIa(parteFijo(0, 30, -3));
  assert.strictEqual(prep.llamar, true);
  assert.strictEqual(prep.parte.ia.enPreparacion, true);
  const r = ejecutarNodo('generar_respuesta.js', prep, {}, { env: ENV_IA });
  assert.ok(r.html.includes('El resumen con IA se está redactando y estará en la próxima visita'));
  assert.strictEqual(r.parte.ia.enPreparacion, true);
  assert.strictEqual(r.parte.dias.length, 1);
  assert.ok(!('peticion' in r.parte), 'el JSON publico no lleva la peticion a la IA');
});

test('IA guardada: la siguiente visita la muestra sin llamar', () => {
  const memoria = {};
  validarIa(prepararIa(parteFijo(0, 30, -3), memoria), respuestaApi(TRANQUILO), memoria);
  const prep = prepararIa(parteFijo(0, 30, -3), memoria);
  assert.strictEqual(prep.llamar, false);
  const r = ejecutarNodo('generar_respuesta.js', prep, {}, { env: ENV_IA });
  assert.ok(r.html.includes(TRANQUILO.titular));
});

test('situacion redondeada: pequenos cambios no piden un resumen nuevo, los importantes si', () => {
  const memoria = {};
  const sinCifras = { ...TRANQUILO, titular: 'Días tranquilos', resumen: 'Sin nieve nueva y sin alertas.' };
  assert.strictEqual(validarIa(prepararIa(parteFijo(0, 41.5, -3.2), memoria), respuestaApi(sinCifras), memoria).ia.disponible, true);
  assert.strictEqual(prepararIa(parteFijo(0, 41.6, -3.3), memoria).llamar, false); // misma situacion
  assert.strictEqual(prepararIa(parteFijo(0, 41.6, -3.3), memoria).ia.guardado, true);
  assert.strictEqual(prepararIa(parteFijo(0, 48, -3.2), memoria).llamar, true);     // rachas: 40 -> 50
  assert.strictEqual(prepararIa(parteFijo(3, 41.5, -3.2), memoria).llamar, true);   // nieve: 0 -> 3 cm
  const datos = prepararIa(parteFijo(0.4, 41.5, -3.6)).datos.dias[0];
  assert.deepStrictEqual([datos.temperatura_min_c, datos.nieve_cm, datos.rachas_kmh], [-4, 0, 40]);
  assert.ok(!Object.is(prepararIa(parteFijo(0, 30, -0.2)).datos.dias[0].temperatura_min_c, -0), 'sin -0');
});

test('situacion redondeada: el modelo puede usar las cifras redondeadas que recibio', () => {
  const r = validarIa(prepararIa(parteFijo(0, 41.5, -3.6)), respuestaApi({ ...TRANQUILO, resumen: 'Rachas de unos 40 km/h y mínimas de -4 grados.' }));
  assert.strictEqual(r.ia.disponible, true, r.ia.motivo);
});

test('webhook de prueba: se responde antes de enviar, diciendo si se enviara', () => {
  const resp = env => ejecutarNodo('generar_respuesta.js', prepararIa(parteFijo(0, 30, -3), {}, env), {}, { env }).correoPrueba;
  assert.strictEqual(resp(ENV_CORREO), 'enviándose a operaciones@example.com (llega en unos segundos; más si se está redactando el resumen con IA)');
  assert.strictEqual(resp({ CORREO_DESTINO: 'x@example.com' }), 'no enviado: el webhook de prueba está desactivado (PERMITIR_PRUEBA_CORREO)');
  assert.strictEqual(resp({ PERMITIR_PRUEBA_CORREO: 'true' }), 'no enviado: falta CORREO_DESTINO');
  const sinDatos = ejecutarNodo('generar_respuesta.js', { error: 'x' }, {}, { env: ENV_CORREO });
  assert.strictEqual(sinDatos.correoPrueba, 'no enviado: no hay datos del tiempo');
});

// ---------- el texto no puede hablar de alertas si no las hay ----------
test('IA: rechaza palabras de alerta en un dia sin alertas (caso real de Ollama)', () => {
  const motivo = salida => validarIa(prepararIa(parteFijo(0, 30, -3)), respuestaApi({ ...TRANQUILO, ...salida })).ia;
  // El titular real que dejo pasar la version anterior: nivel "tranquilo", pero el texto dice "Alerta"
  assert.strictEqual(motivo({ titular: 'Alerta de nieve: Formigal-Panticosa sin nieve' }).motivo, 'el texto habla de "alerta", pero no hay alertas');
  assert.strictEqual(motivo({ resumen: 'Posible cierre de remontes el domingo.' }).motivo, 'el texto habla de "cierre", pero no hay alertas');
  assert.strictEqual(motivo({ recomendaciones: ['Cuidado: la bajada es peligrosa.'] }).motivo, 'el texto habla de "peligrosa", pero no hay alertas');
  assert.strictEqual(motivo({ resumen: 'Los remontes podrían cerrarse... o no: CERRADOS.' }).motivo, 'el texto habla de "cerrados", pero no hay alertas');
});

test('IA: las negaciones si se aceptan ("sin alertas", "no hay riesgo de cierre")', () => {
  const ok = salida => validarIa(prepararIa(parteFijo(0, 30, -3)), respuestaApi({ ...TRANQUILO, ...salida })).ia;
  for (const frase of ['Domingo sin alertas', 'Ninguna alerta para el domingo', 'Sin ningún peligro a la vista',
    'No se esperan alertas', 'No hay riesgo de cierre de remontes', 'Ningún aviso ni alerta']) {
    const r = ok({ titular: frase });
    assert.strictEqual(r.disponible, true, `${frase}: ${r.motivo}`);
  }
  // Palabras que solo se parecen no cuentan
  assert.strictEqual(ok({ resumen: 'Día alertado... no: día despejado y tranquilo.' }).disponible, true);
});

test('IA: con alertas reales, hablar de alertas es correcto', () => {
  const r = validarIa(prepararIa(parteFijo(0, 85, -3)), respuestaApi({
    titular: 'Alerta por viento el domingo', resumen: 'Rachas de hasta 85 km/h: posible cierre de remontes.', nivel: 'peligro', recomendaciones: ['Consulta el estado de los remontes.'],
  }));
  assert.strictEqual(r.ia.disponible, true, r.ia.motivo);
});

// ---------- historico (PostgreSQL) ----------
// Open-Meteo con past_days: dias anteriores + hoy + futuros
const conPasados = () => ({
  daily: {
    time: [diaMadrid(-2), diaMadrid(-1), diaMadrid(0), diaMadrid(1)],
    temperature_2m_max: [1, 2, 3, 4], temperature_2m_min: [-5, -12, -3, -2],
    snowfall_sum: [20, 0, 0, 0], wind_gusts_10m_max: [30, 40, 80, 20],
  },
});

test('historico: el parte es de hoy en adelante y el registro lleva todos los dias', () => {
  const p = ejecutarNodo('generar_parte.js', conPasados());
  assert.deepStrictEqual(p.dias.map(d => d.fecha), [diaMadrid(0), diaMadrid(1)]);
  assert.deepStrictEqual(p.registro.map(d => [d.fecha, d.tipo]),
    [[diaMadrid(-2), 'estimado'], [diaMadrid(-1), 'estimado'], [diaMadrid(0), 'previsto'], [diaMadrid(1), 'previsto']]);
  // Las alertas de los dias pasados se calculan igual (nevada hace 2 dias, frio ayer)
  assert.ok(p.registro[0].alertas[0].startsWith('NEVADA'));
  assert.ok(p.registro[1].alertas[0].startsWith('FRÍO'));
  // Las alertas del parte solo cuentan de hoy en adelante
  assert.strictEqual(p.hayAlertas, true);
  assert.ok(p.dias[0].alertas[0].startsWith('VIENTO'));
});

test('historico: con datos de respaldo no hay registro (no hay nada nuevo que guardar)', () => {
  const memoria = {};
  ejecutarNodo('generar_parte.js', conPasados(), memoria);
  const p = ejecutarNodo('generar_parte.js', { error: 'timeout' }, memoria);
  assert.strictEqual(p.registro, undefined);
  assert.strictEqual(ejecutarNodo('preparar_historico.js', {}, {}, { nodos: { 'Generar parte': p } }), null);
});

test('historico: prepara las filas para PostgreSQL', () => {
  const p = ejecutarNodo('generar_parte.js', conPasados());
  const h = ejecutarNodo('preparar_historico.js', {}, {}, { nodos: { 'Generar parte': p } });
  assert.strictEqual(h.estacion, 'Formigal-Panticosa');
  assert.strictEqual(h.filas.length, 4);
  assert.deepStrictEqual(Object.keys(h.filas[0]).sort(), ['alertas', 'fecha', 'nieve_cm', 'racha_kmh', 'tipo', 'tmax', 'tmin']);
  // Con el API del tiempo caido (parte = { error }), nada
  assert.strictEqual(ejecutarNodo('preparar_historico.js', {}, {}, { nodos: { 'Generar parte': { error: 'x' } } }), null);
});

test('historico: nodo de PostgreSQL, consulta parametrizada y esquema', () => {
  const wf = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'workflow_parte_nieve.json'), 'utf8'));
  const n = wf.nodes.find(x => x.name === 'Guardar historico');
  assert.strictEqual(n.type, 'n8n-nodes-base.postgres');
  assert.strictEqual(n.parameters.operation, 'executeQuery');
  assert.match(n.parameters.query, /INSERT INTO dia_meteo .*ON CONFLICT \(estacion, fecha\) DO UPDATE/s);
  assert.ok(!/\$\{|'\s*\+/.test(n.parameters.query), 'sin valores concatenados en el SQL: todo va como parametro');
  assert.strictEqual(n.parameters.options.queryReplacement, '={{ $json.estacion }},{{ JSON.stringify($json.filas) }}');
  assert.deepStrictEqual(n.credentials, { postgres: { id: 'PostgresParte001', name: 'PostgreSQL parte de nieve' } });
  assert.strictEqual(n.onError, 'continueRegularOutput');
  const om = wf.nodes.find(x => x.name === 'Open-Meteo API').parameters.queryParameters.parameters;
  assert.strictEqual(om.find(p => p.name === 'past_days').value, '30');
  // Las columnas del INSERT existen en el esquema
  const esquema = fs.readFileSync(path.join(__dirname, '..', 'docker', 'postgres', 'esquema.sql'), 'utf8');
  for (const col of ['estacion', 'fecha', 'tipo', 'tmin', 'tmax', 'nieve_cm', 'racha_kmh', 'alertas', 'actualizado']) {
    assert.match(esquema, new RegExp(`\\n\\s+${col}\\s`), `columna ${col}`);
  }
  assert.ok(fs.readFileSync(path.join(__dirname, '..', 'docker', 'init.sh'), 'utf8').includes("id: 'PostgresParte001'"));
});

// ---------- pagina y JSON del historico ----------
const DIAS_HIST = [
  { fecha: '2026-11-28', tipo: 'estimado', tmin: -12.5, tmax: 1, nieve_cm: 15, racha_kmh: 40, alertas: ['NEVADA FUERTE (>= 10 cm)', 'FRÍO INTENSO (<= -10 °C)'] },
  { fecha: '2026-11-29', tipo: 'medido', tmin: -3, tmax: 4, nieve_cm: 0.4, racha_kmh: 75, alertas: ['VIENTO FUERTE: posible cierre de remontes (rachas >= 70 km/h)'] },
  { fecha: '2026-11-30', tipo: 'previsto', tmin: -2, tmax: 6, nieve_cm: 0, racha_kmh: 30, alertas: [] },
];
const historicoCon = (json, env = {}) => ejecutarNodo('generar_historico.js', json, {}, {
  nodos: { 'Configuracion historico': ejecutarNodo('configuracion.js', {}, {}, { env }) } });

test('historico: JSON con resumen de los dias pasados (no de la prevision)', () => {
  const r = historicoCon({ dias: DIAS_HIST });
  assert.strictEqual(r.sinDatos, false);
  assert.deepStrictEqual(r.historico.resumen, { dias: 2, estimados: 1, medidos: 1, precip_total_mm: null, nieve_total_cm: 15.4, racha_max_kmh: 75, temperatura_min_c: -12.5, dias_con_alerta: 2 });
  assert.strictEqual(r.historico.dias.length, 3);
  assert.deepStrictEqual(r.historico.umbrales, { nieve_cm: 10, racha_kmh: 70, frio_c: -10 });
  assert.match(r.historico.nota, /modelo de Open-Meteo, no mediciones/);
});

test('historico: pagina con grafico, tarjetas, alertas con icono, prevision y tabla', () => {
  const h = historicoCon({ dias: DIAS_HIST }).html;
  assert.ok(h.includes('<svg id="grafico"'));
  assert.ok(h.includes('15,4 cm') && h.includes('75 km/h') && h.includes('-12,5 °C') && h.includes('Últimos 2 días'));
  assert.strictEqual((h.match(/class="alerta"/g) || []).length, 2);   // dos dias con alerta: icono + leyenda
  assert.ok(h.includes('▲ día con alerta'));
  assert.ok(h.includes('class="prevision"') && h.includes('>Previsión<'));
  assert.ok(h.includes('umbral 70') && h.includes('umbral 10 cm') && h.includes('umbral -10°'));
  assert.ok(h.includes('Ver los datos en tabla') && (h.match(/<tr/g) || []).length === 4); // cabecera + 3 dias
  assert.ok(h.includes('prefers-color-scheme:dark'));
});

test('historico: sin dias con alerta lo dice con texto', () => {
  const h = historicoCon({ dias: [{ ...DIAS_HIST[2] }] }).html;
  assert.ok(h.includes('Ningún día con alerta en el periodo.'));
});

test('historico: sin datos todavia, lo explica', () => {
  const r = historicoCon({ dias: [] });
  assert.strictEqual(r.historico.resumen, null);
  assert.ok(r.html.includes('Todavía no hay datos guardados'));
  assert.ok(!r.html.includes('<svg'));
});

test('historico: base de datos caida -> aviso y 503', () => {
  const r = historicoCon({ error: 'connect ECONNREFUSED' });
  assert.strictEqual(r.sinDatos, true);
  assert.ok(r.html.includes('Histórico no disponible'));
  assert.deepStrictEqual(r.historico, { error: 'no se ha podido leer la base de datos del histórico' });
});

test('historico: escapa los textos, tambien dentro del script del grafico', () => {
  const r = historicoCon({ dias: [{ ...DIAS_HIST[0], alertas: ['</script><b>x'] }] }, { ESTACION: 'Mi <estación>' });
  assert.ok(r.html.includes('Histórico - Mi &lt;estación&gt;'));
  const script = r.html.slice(r.html.indexOf('<script>') + 8, r.html.lastIndexOf('</script>'));
  assert.ok(!script.includes('</script>'), 'nada puede cerrar el script antes de tiempo');
  assert.ok(!r.html.includes('<b>x'));
});

test('historico: nodos de consulta (SQL en una fila, siempre responde)', () => {
  const wf = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'workflow_parte_nieve.json'), 'utf8'));
  const nodo = n => wf.nodes.find(x => x.name === n);
  const siguiente = n => wf.connections[n].main[0].map(c => c.node);
  for (const w of ['Webhook historico', 'Webhook historico web']) assert.deepStrictEqual(siguiente(w), ['Configuracion historico']);
  assert.deepStrictEqual(siguiente('Configuracion historico'), ['Leer historico']);
  assert.deepStrictEqual(siguiente('Leer historico'), ['Generar historico']);
  assert.deepStrictEqual(siguiente('Generar historico'), ['Responder historico']);
  assert.strictEqual(nodo('Configuracion historico').parameters.jsCode, nodo('Configuracion').parameters.jsCode);
  const leer = nodo('Leer historico');
  assert.match(leer.parameters.query, /json_agg\(.*ORDER BY fecha\), '\[\]'::json\) AS dias/s);
  assert.match(leer.parameters.query, /WHERE estacion = \$1 AND fecha >= current_date - 30/);
  assert.strictEqual(leer.parameters.options.queryReplacement, '={{ $json.estacion }}');
  assert.strictEqual(leer.onError, 'continueRegularOutput');
  assert.strictEqual(leer.alwaysOutputData, true);
  assert.strictEqual(nodo('Webhook historico web').parameters.path, 'parte-nieve-historico-web');
});

test('historico: los dias estimados por el modelo se distinguen de los medidos', () => {
  const h = historicoCon({ dias: DIAS_HIST }).html;
  assert.ok(h.includes('estimado (modelo)') && h.includes('medido (estación)') && h.includes('<td>previsión</td>'));
  assert.match(h, /pueden diferir mucho de la realidad|Fuente: AEMET/);
  // Solo estimados: todas las tarjetas lo dicen
  const est = historicoCon({ dias: DIAS_HIST.map(d => d.tipo === 'medido' ? { ...d, tipo: 'estimado' } : d) }).html;
  assert.strictEqual((est.match(/class="t-nota">estimación del modelo</g) || []).length, 4);
});

test('historico: el esquema se aplica en cada arranque y migra los datos antiguos', () => {
  const esquema = fs.readFileSync(path.join(__dirname, '..', 'docker', 'postgres', 'esquema.sql'), 'utf8');
  assert.match(esquema, /CREATE TABLE IF NOT EXISTS dia_meteo/);
  assert.match(esquema, /UPDATE dia_meteo SET tipo = 'estimado' WHERE tipo = 'registrado'/);
  assert.match(esquema, /CHECK \(tipo IN \('estimado', 'medido', 'previsto'\)\)/);
  assert.match(esquema, /DROP CONSTRAINT IF EXISTS/, 'idempotente: se puede ejecutar en cada arranque');
  const compose = fs.readFileSync(path.join(__dirname, '..', 'docker-compose.yml'), 'utf8');
  assert.match(compose, /postgres-esquema:[\s\S]*ON_ERROR_STOP=1[\s\S]*\/esquema\.sql/);
  assert.match(compose, /postgres-esquema:\s*\n\s*condition: service_completed_successfully/, 'n8n espera a que el esquema este al dia');
});

// ---------- mediciones de AEMET ----------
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

test('AEMET: une las mediciones con el modelo (formato real: texto JSON en "data")', () => {
  const memoria = {};
  const r = combinar([{ data: JSON.stringify(AEMET_REAL) }], memoria);
  assert.strictEqual(r.filas.length, 3);
  const [d15, d18, d19] = r.filas;
  // 15: temperaturas y lluvia medidas, racha del modelo (la estacion no la midio)
  assert.deepStrictEqual([d15.tmin, d15.tmax, d15.precip_mm, d15.racha_kmh], [2.2, 4.9, 9.5, 40]);
  assert.deepStrictEqual(d15.fuentes, { tmin: 'estacion', tmax: 'estacion', racha_kmh: 'modelo', nieve_cm: 'modelo', precip_mm: 'estacion' });
  // 18: 22,5 m/s = 81 km/h -> alerta de viento que el modelo (40 km/h) no daba
  assert.strictEqual(d18.racha_kmh, 81);
  assert.strictEqual(d18.fuentes.racha_kmh, 'estacion');
  assert.ok(d18.alertas[0].startsWith('VIENTO FUERTE'));
  // 19: "Ip" = precipitacion inapreciable = 0
  assert.strictEqual(d19.precip_mm, 0);
  // La nieve sigue siendo la del modelo
  assert.ok(r.filas.every(f => f.nieve_cm === 2 && f.tipo === 'medido'));
  assert.ok(memoria.aemet.ultimoExito && memoria.aemet.ultimoResultado === '3 días medidos');
});

test('AEMET: tambien acepta un item por dia', () => {
  assert.strictEqual(combinar(AEMET_REAL).filas.length, 3);
});

test('AEMET: datos raros o incompletos no se usan', () => {
  const r = combinar([
    { ...AEMET_REAL[0], tmin: '' },                    // sin temperatura: se queda el modelo
    { ...AEMET_REAL[1], tmin: '30', tmax: '5' },       // minima mayor que la maxima
    { ...AEMET_REAL[2], racha: '999' },                // racha imposible: se usa la del modelo
    { ...AEMET_REAL[2], fecha: '2099-01-01' },         // futuro: no
    { ...AEMET_REAL[2], fecha: '2020-01-01' },         // fuera del historico: no
  ]);
  assert.strictEqual(r.filas.length, 1);
  assert.strictEqual(r.filas[0].fecha, '2026-11-19');
  assert.deepStrictEqual([r.filas[0].racha_kmh, r.filas[0].fuentes.racha_kmh], [40, 'modelo']);
});

test('AEMET: si fallo, no cuenta como exito (se reintenta pronto)', () => {
  const memoria = { aemet: { ultimoIntento: new Date().toISOString() } };
  assert.strictEqual(combinar([{ error: { message: 'timeout of 60000ms exceeded' } }], memoria), null);
  assert.strictEqual(memoria.aemet.ultimoExito, undefined);
  assert.strictEqual(memoria.aemet.ultimoResultado, 'sin datos de AEMET');
});

const prepararAemet = (memoria, env = ENV_AEMET, parte = parteConRegistro()) =>
  ejecutarNodo('preparar_aemet.js', {}, memoria, { env, nodos: { 'Generar parte': parte } });

test('AEMET: cuando se pide (clave, 6 h tras un exito, 30 min tras un intento)', () => {
  const hace = min => new Date(Date.now() - min * 60000).toISOString();
  assert.strictEqual(prepararAemet({}, {}), null, 'sin clave, nunca');
  assert.strictEqual(prepararAemet({}, ENV_AEMET, { error: 'x' }), null, 'sin datos del modelo, no');
  const m = {};
  const p = prepararAemet(m);
  assert.match(p.url, /\/valores\/climatologicos\/diarios\/datos\/fechaini\/\d{4}-\d\d-\d\dT00:00:00UTC\/fechafin\/\d{4}-\d\d-\d\dT23:59:59UTC\/estacion\/9445L$/);
  assert.ok(m.aemet.ultimoIntento);
  assert.strictEqual(prepararAemet({ aemet: { ultimoIntento: hace(10) } }), null, 'intento hace 10 min: espera');
  assert.ok(prepararAemet({ aemet: { ultimoIntento: hace(40) } }), 'fallo hace 40 min: reintenta');
  assert.strictEqual(prepararAemet({ aemet: { ultimoIntento: hace(60), ultimoExito: hace(60) } }), null, 'exito hace 1 h: espera');
  assert.ok(prepararAemet({ aemet: { ultimoIntento: hace(400), ultimoExito: hace(400) } }), 'exito hace mas de 6 h: pide');
  assert.match(prepararAemet({}, { ...ENV_AEMET, AEMET_ESTACION: '9444' }).url, /estacion\/9444$/);
});

test('AEMET: pagina con las fuentes de cada dato y la atribucion', () => {
  const filas = combinar([{ data: JSON.stringify(AEMET_REAL) }]).filas;
  const h = historicoCon({ dias: [...filas, { ...DIAS_HIST[2] }] }, ENV_AEMET).html;
  assert.ok(h.includes('Fuente: AEMET') && h.includes('estación de AEMET 9445L'));
  assert.ok(h.includes('La nieve es siempre estimación del modelo'));
  assert.ok(h.includes('class="t-nota">medida 2 de 3 días (AEMET)<'), 'racha medida 2 de 3 dias');
  assert.ok(h.includes('class="t-nota">medida (AEMET)<'), 'temperaturas medidas todos los dias');
  assert.ok(h.includes('>Precipitación<') && h.includes('37 mm'));
  assert.ok(h.includes('40 (modelo)'), 'la racha del modelo se marca en la tabla');
  const j = historicoCon({ dias: filas }, ENV_AEMET).historico;
  assert.strictEqual(j.fuente_mediciones, 'AEMET, estación 9445L');
  assert.strictEqual(j.resumen.medidos, 3);
});

test('AEMET: nodos, credencial y el modelo no pisa los dias medidos', () => {
  const wf = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'workflow_parte_nieve.json'), 'utf8'));
  const nodo = n => wf.nodes.find(x => x.name === n);
  const siguiente = n => wf.connections[n].main[0].map(c => c.node);
  assert.deepStrictEqual(siguiente('Guardar historico'), ['Preparar AEMET']);
  assert.deepStrictEqual(siguiente('Preparar AEMET'), ['AEMET pedir']);
  assert.deepStrictEqual(siguiente('AEMET pedir'), ['AEMET datos']);
  assert.deepStrictEqual(siguiente('AEMET datos'), ['Combinar AEMET']);
  assert.deepStrictEqual(siguiente('Combinar AEMET'), ['Guardar AEMET']);
  assert.deepStrictEqual(nodo('AEMET pedir').credentials, { httpHeaderAuth: { id: 'AemetParteNieve1', name: 'AEMET OpenData' } });
  for (const n of ['AEMET pedir', 'AEMET datos', 'Guardar AEMET']) assert.strictEqual(nodo(n).onError, 'continueRegularOutput');
  assert.strictEqual(nodo('Guardar historico').alwaysOutputData, true);
  assert.match(nodo('Guardar historico').parameters.query, /WHERE dia_meteo\.tipo <> 'medido';/);
  assert.match(nodo('Guardar AEMET').parameters.query, /precip_mm, alertas, fuentes/);
  const compose = fs.readFileSync(path.join(__dirname, '..', 'docker-compose.yml'), 'utf8');
  assert.ok(compose.includes('AEMET_CONFIGURADA=${AEMET_API_KEY:+true}'));
  assert.strictEqual(compose.match(/AEMET_API_KEY=/g).length, 1, 'la clave solo se pasa a n8n-init');
  const esquema = fs.readFileSync(path.join(__dirname, '..', 'docker', 'postgres', 'esquema.sql'), 'utf8');
  assert.match(esquema, /ADD COLUMN IF NOT EXISTS precip_mm/);
  assert.match(esquema, /ADD COLUMN IF NOT EXISTS fuentes jsonb/);
});

// ---------- codigo comun (una sola copia) ----------
test('comun: las funciones compartidas solo existen en src/comun.js', () => {
  const dir = path.join(__dirname, '..', 'src');
  const definiciones = /\b(function alertasDelDia|const esc =|const hoyMadrid =|const diaLegible =|const fechaCorta =|const diaCorto =|DIAS_SEMANA = \[|toLocaleDateString\('sv-SE')/;
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.js') && f !== 'comun.js')) {
    assert.ok(!definiciones.test(fs.readFileSync(path.join(dir, f), 'utf8')), `${f} repite algo de comun.js`);
  }
  // Y cada nodo Code del flujo lleva el bloque comun delante, una sola vez
  const wf = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'workflow_parte_nieve.json'), 'utf8'));
  for (const n of wf.nodes.filter(n => n.type === 'n8n-nodes-base.code')) {
    assert.ok(n.parameters.jsCode.startsWith(COMUN), n.name);
    assert.strictEqual(n.parameters.jsCode.split('function alertasDelDia').length, 2, n.name);
  }
});

test('comun: alertas, fechas y escape', () => {
  const f = new Function(`${COMUN}; return { alertasDelDia, esc, diaLegible, diaCorto, fechaCorta, hoyMadrid };`)();
  const u = { nieve_cm: 10, racha_kmh: 70, frio_c: -10 };
  assert.deepStrictEqual(f.alertasDelDia(u, { nieve_cm: 9.9, racha_kmh: 69.9, tmin: -9.9 }), []);
  assert.strictEqual(f.alertasDelDia(u, { nieve_cm: 10, racha_kmh: 70, tmin: -10 }).length, 3);
  assert.strictEqual(f.esc('<a href="x">&'), '&lt;a href=&quot;x&quot;&gt;&amp;');
  assert.strictEqual(f.diaLegible('2037-11-29'), 'domingo, 29 nov');
  assert.strictEqual(f.diaLegible('2037-11-29', true), 'Domingo, 29 nov');
  assert.strictEqual(f.diaCorto('2037-11-29'), 'dom');
  assert.strictEqual(f.fechaCorta('2026-12-02'), '2 dic');
  assert.match(f.hoyMadrid(), /^\d{4}-\d\d-\d\d$/);
});

test('comun: los dias medidos y los del modelo dan las mismas alertas con los mismos valores', () => {
  // Antes estaban copiadas en dos nodos: ahora las dos rutas usan alertasDelDia
  const p = ejecutarNodo('generar_parte.js', { daily: { time: [diaMadrid(-1)], temperature_2m_max: [1], temperature_2m_min: [-12], snowfall_sum: [12], wind_gusts_10m_max: [72] } });
  const m = combinar([{ fecha: diaMadrid(-1), indicativo: '9445L', tmin: '-12', tmax: '1', racha: '20', prec: '0' }], {},
    parteConRegistro([{ ...p.registro[0] }]));
  assert.deepStrictEqual(m.filas[0].alertas, p.registro[0].alertas);
});
