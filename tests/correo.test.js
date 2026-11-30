// Aviso por correo y webhook de prueba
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
  ENV_CORREO,
  respuestaCon,
  parteFijo,
  prepararIa,
} = require('./ayuda');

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

test('webhook de prueba: se responde antes de enviar, diciendo si se enviara', () => {
  const resp = env => ejecutarNodo('generar_respuesta.js', prepararIa(parteFijo(0, 30, -3), {}, env), {}, { env }).correoPrueba;
  assert.strictEqual(resp(ENV_CORREO), 'enviándose a operaciones@example.com (llega en unos segundos; más si se está redactando el resumen con IA)');
  assert.strictEqual(resp({ CORREO_DESTINO: 'x@example.com' }), 'no enviado: el webhook de prueba está desactivado (PERMITIR_PRUEBA_CORREO)');
  assert.strictEqual(resp({ PERMITIR_PRUEBA_CORREO: 'true' }), 'no enviado: falta CORREO_DESTINO');
  const sinDatos = ejecutarNodo('generar_respuesta.js', { error: 'x' }, {}, { env: ENV_CORREO });
  assert.strictEqual(sinDatos.correoPrueba, 'no enviado: no hay datos del tiempo');
});
