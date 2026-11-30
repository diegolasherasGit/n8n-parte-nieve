// Estructura del flujo exportado (workflow_parte_nieve.json)
// Ejecutar: node --test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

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

test('lienzo: ningun nodo se solapa con otro ni con las notas', () => {
  for (const archivo of ['workflow_parte_nieve.json', 'workflow_vigilancia.json']) {
    const wf = JSON.parse(fs.readFileSync(path.join(__dirname, '..', archivo), 'utf8'));
    // Cada nodo ocupa unos 100 x 100 px (mas su nombre debajo); cada nota, su ancho x alto
    const cajas = wf.nodes.map(n => n.type === 'n8n-nodes-base.stickyNote'
      ? { n: n.name, x: n.position[0], y: n.position[1], w: n.parameters.width, h: n.parameters.height, nota: true }
      : { n: n.name, x: n.position[0], y: n.position[1], w: 100, h: 120 });
    for (let i = 0; i < cajas.length; i++) for (let j = i + 1; j < cajas.length; j++) {
      const a = cajas[i], b = cajas[j];
      const solapan = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      assert.ok(!solapan, `${archivo}: "${a.n}" se solapa con "${b.n}"`);
    }
    assert.ok(cajas.some(c => c.nota), `${archivo}: tiene notas que explican el lienzo`);
  }
});
