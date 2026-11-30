// Parte: alertas, datos de respaldo, configuración y calidad de datos
// Ejecutar: node --test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const {
  ejecutarNodo,
  diaMadrid,
  LUGAR_POR_DEFECTO,
  datos,
} = require('./ayuda');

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

test('datos de respaldo sin coordenadas: no se usan', () => {
  const memoria = { ultimo: { actualizado: new Date().toISOString(), daily: datos(5, 30, -3).daily } };
  assert.throws(() => ejecutarNodo('generar_parte.js', { error: 'timeout' }, memoria), /no hay datos guardados/);
});
