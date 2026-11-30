// Vigilancia: estado de cada parte, avisos por correo y flujo de errores
// Ejecutar: node --test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { ejecutarNodo, datos, ENV_CORREO, ENV_IA, parteFijo, prepararIa, validarIa, respuestaApi, TRANQUILO } = require('./ayuda');

const cfg = env => ejecutarNodo('configuracion.js', {}, {}, { env });
const cfgAvisos = env => ejecutarNodo('config_avisos.js', {}, {}, { env });
const estado = (memoria, env = {}) => ejecutarNodo('generar_estado.js', {}, memoria, { nodos: { 'Configuracion estado': cfg(env) } });
const hace = min => new Date(Date.now() - min * 60000).toISOString();

test('estado: cada parte apunta si fue bien o mal', () => {
  const memoria = {};
  ejecutarNodo('generar_parte.js', datos(0, 30, -3), memoria);
  assert.ok(memoria.estado.openMeteo.ultimoOk);
  ejecutarNodo('generar_parte.js', { error: 'timeout' }, memoria);
  assert.match(memoria.estado.openMeteo.motivo, /no responde; se usan los datos de respaldo/);
  // IA: fallo y luego exito
  validarIa(prepararIa(parteFijo(0, 30, -3)), { error: { message: 'x', cause: { message: '401 - "{}"' } } }, memoria);
  assert.match(memoria.estado.ia.motivo, /clave de la API no es válida/);
  validarIa(prepararIa(parteFijo(0, 30, -3)), respuestaApi(TRANQUILO), memoria);
  assert.ok(memoria.estado.ia.ultimoOk >= memoria.estado.ia.ultimoFallo);
});

test('estado: resumen por parte (ok, fallo, desactivado, sin datos)', () => {
  const memoria = { estado: {
    openMeteo: { ultimoOk: hace(5), detalle: 'datos en directo' },
    baseDatos: { ultimoOk: hace(60), ultimoFallo: hace(5), motivo: 'no se pudo guardar el histórico: connection refused' },
    aemet: { ultimoOk: hace(500), ultimoFallo: hace(10), motivo: 'AEMET rechaza la clave (HTTP 401): puede haber caducado' },
  } };
  const e = estado(memoria, { AEMET_CONFIGURADA: 'true' });
  const por = Object.fromEntries(e.componentes.map(c => [c.id, c.estado]));
  assert.deepStrictEqual(por, { openMeteo: 'ok', baseDatos: 'fallo', ia: 'desactivado', aemet: 'fallo' });
  assert.strictEqual(e.ok, false);
  assert.deepStrictEqual(e.problemas, [
    'Histórico (PostgreSQL): no se pudo guardar el histórico: connection refused',
    'Mediciones de AEMET (estación 9445L): AEMET rechaza la clave (HTTP 401): puede haber caducado',
  ]);
  // Recien instalado: nada que avisar
  const nuevo = estado({});
  assert.strictEqual(nuevo.ok, true);
  assert.strictEqual(nuevo.componentes[0].estado, 'sin datos todavía');
});

const avisoEstado = (respuesta, env = ENV_CORREO) => ejecutarNodo('aviso_estado.js', respuesta, {}, { nodos: { 'Configuracion estado diario': cfgAvisos(env) } });

test('vigilancia diaria: avisa solo si hay problemas', () => {
  assert.strictEqual(avisoEstado({ ok: true, problemas: [], componentes: [] }), null);
  const e = estado({ estado: { aemet: { ultimoFallo: hace(1), motivo: 'AEMET limita las peticiones (HTTP 429); se reintentará' } } }, { AEMET_CONFIGURADA: 'true' });
  const c = avisoEstado(e);
  assert.strictEqual(c.asunto, '[Aviso] Parte de nieve Formigal-Panticosa: 1 problema');
  assert.strictEqual(c.para, 'operaciones@example.com');
  assert.match(c.texto, /- Mediciones de AEMET \(estación 9445L\): AEMET limita las peticiones/);
  assert.match(c.texto, /✗ Mediciones de AEMET \(estación 9445L\): fallo/);
  // Si ni siquiera responde el estado, tambien avisa
  assert.match(avisoEstado({ error: { message: 'connect ECONNREFUSED' } }).texto, /el flujo principal no responde/);
  // Sin destinatario, nada
  assert.strictEqual(avisoEstado(e, { PERMITIR_PRUEBA_CORREO: 'true' }), null);
});

test('flujo de errores: aviso con el nodo y el error', () => {
  const fallo = { execution: { id: '231', url: 'http://localhost:5678/workflow/ParteNieveFormig/executions/231', mode: 'trigger',
    lastNodeExecuted: 'Enviar correo', error: { message: 'connect ECONNREFUSED 172.18.0.4:465 [line 3]' } },
    workflow: { id: 'ParteNieveFormig', name: 'Parte de nieve Formigal-Panticosa' } };
  const c = ejecutarNodo('aviso_fallo.js', {}, {}, { nodos: { 'Configuracion fallo': cfgAvisos(ENV_CORREO), 'Error en el parte': fallo } });
  assert.strictEqual(c.asunto, '[Fallo] Parte de nieve Formigal-Panticosa: error en "Enviar correo"');
  assert.match(c.texto, /Nodo: Enviar correo\nError: connect ECONNREFUSED 172\.18\.0\.4:465\nEjecución: 231 \(http/);
  assert.ok(!c.texto.includes('[line'));
  assert.ok(!/\n\n\n/.test(c.texto));
  // Datos minimos (sin url ni modo): no deja huecos raros
  const min = ejecutarNodo('aviso_fallo.js', {}, {}, { nodos: { 'Configuracion fallo': cfgAvisos(ENV_CORREO), 'Error en el parte': { execution: {} } } });
  assert.match(min.texto, /Nodo: desconocido\nError: sin mensaje/);
});

test('vigilancia: flujos, flujo de errores y estado', () => {
  const leer = f => JSON.parse(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'));
  const parte = leer('workflow_parte_nieve.json'), vig = leer('workflow_vigilancia.json');
  assert.strictEqual(parte.settings.errorWorkflow, vig.id, 'si el parte falla, n8n lanza la vigilancia');
  assert.strictEqual(vig.id, 'ParteNieveVigila');
  const nodo = (wf, n) => wf.nodes.find(x => x.name === n);
  const siguiente = (wf, n) => wf.connections[n].main[0].map(c => c.node);
  assert.strictEqual(nodo(vig, 'Error en el parte').type, 'n8n-nodes-base.errorTrigger');
  assert.deepStrictEqual(siguiente(vig, 'Error en el parte'), ['Configuracion fallo']);
  assert.deepStrictEqual(siguiente(vig, 'Aviso de fallo'), ['Enviar aviso']);
  assert.deepStrictEqual(siguiente(vig, 'Cada dia 08:00'), ['Configuracion estado diario']);
  assert.strictEqual(nodo(vig, 'Consultar estado').parameters.url, 'http://localhost:5678/webhook/parte-nieve-estado');
  assert.deepStrictEqual(siguiente(vig, 'Aviso de problemas'), ['Enviar aviso']);
  assert.deepStrictEqual(nodo(vig, 'Enviar aviso').credentials, { smtp: { id: 'SmtpParteNieve01', name: 'SMTP parte de nieve' } });
  assert.strictEqual(nodo(parte, 'Webhook estado').parameters.path, 'parte-nieve-estado');
  assert.deepStrictEqual(siguiente(parte, 'Generar estado'), ['Responder estado']);
  // n8n-init importa los dos (vigilancia primero) y el compose monta los dos
  const init = fs.readFileSync(path.join(__dirname, '..', 'docker', 'init.sh'), 'utf8');
  assert.match(init, /FLUJOS="\/proyecto\/workflow_vigilancia\.json \/proyecto\/workflow_parte_nieve\.json"/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'docker-compose.yml'), 'utf8'), /workflow_vigilancia\.json:\/proyecto\/workflow_vigilancia\.json:ro/);
});

test('vigilancia: puede avisar aunque la configuracion del parte este mal (caso real)', () => {
  // Un umbral que no es un numero hace fallar el parte...
  assert.throws(() => cfg({ UMBRAL_NIEVE_CM: 'abc' }), /UMBRAL_NIEVE_CM debe ser un número/);
  // ...pero la configuracion de los avisos no lo lee, asi que la vigilancia si puede avisar
  const c = cfgAvisos({ UMBRAL_NIEVE_CM: 'abc', CORREO_DESTINO: ' ops@example.com ' });
  assert.deepStrictEqual(c, { estacion: 'Formigal-Panticosa', correo: { destino: 'ops@example.com', remitente: 'ops@example.com' } });
  const wf = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'workflow_vigilancia.json'), 'utf8'));
  for (const n of ['Configuracion fallo', 'Configuracion estado diario']) {
    assert.ok(wf.nodes.find(x => x.name === n).parameters.jsCode.includes('Solo lo necesario para avisar'), n);
  }
});
