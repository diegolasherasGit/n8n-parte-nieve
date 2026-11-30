// Página web y JSON del parte
// Ejecutar: node --test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const {
  ejecutarNodo,
  datos,
} = require('./ayuda');

test('el HTML se genera y marca las alertas', () => {
  const parte = ejecutarNodo('generar_parte.js', datos(14, 85, -12));
  const h = ejecutarNodo('generar_respuesta.js', parte).html;
  assert.ok(h.includes('HAY ALERTAS'));
  assert.ok(h.includes('Formigal-Panticosa'));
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

test('el aviso no muestra la referencia de linea que anade n8n', () => {
  const h = ejecutarNodo('generar_respuesta.js', { error: 'Open-Meteo no responde y todavia no hay datos guardados [line 26]' }).html;
  assert.ok(h.includes('no hay datos guardados</p>'));
  assert.ok(!h.includes('[line'));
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
