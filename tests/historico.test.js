// Histórico (PostgreSQL): guardado, página y JSON
// Ejecutar: node --test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const {
  ejecutarNodo,
  diaMadrid,
  datos,
  conPasados,
  DIAS_HIST,
  historicoCon,
} = require('./ayuda');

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
