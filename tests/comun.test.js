// Funciones comunes (src/comun.js)
// Ejecutar: node --test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const {
  COMUN,
  ejecutarNodo,
  diaMadrid,
  parteConRegistro,
  combinar,
} = require('./ayuda');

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
