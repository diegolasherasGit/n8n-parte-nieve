// Mediciones de la estación de AEMET
// Ejecutar: node --test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const {
  datos,
  DIAS_HIST,
  historicoCon,
  AEMET_REAL,
  ENV_AEMET,
  combinar,
  prepararAemet,
} = require('./ayuda');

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
  assert.strictEqual(memoria.aemet.ultimoResultado, 'AEMET no respondió o no devolvió datos');
  assert.strictEqual(memoria.estado.aemet.motivo, 'AEMET no respondió o no devolvió datos');
});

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

test('AEMET: el motivo del fallo queda apuntado para el estado (clave caducada, limite)', () => {
  const motivo = error => { const m = {}; combinar([{ error }], m); return m.estado.aemet.motivo; };
  assert.match(motivo({ message: 'Authorization failed', cause: { message: '401 - "{}"' } }), /rechaza la clave \(HTTP 401\): puede haber caducado/);
  assert.match(motivo({ message: "Try spacing your requests out", cause: { message: 'Request failed with status code 429' } }), /limita las peticiones \(HTTP 429\)/);
  const m = {};
  combinar([{ data: JSON.stringify(AEMET_REAL) }], m);
  assert.deepStrictEqual([m.estado.aemet.detalle, !!m.estado.aemet.ultimoOk], ['3 días medidos', true]);
});
