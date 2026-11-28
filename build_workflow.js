// Genera workflow_parte_nieve.json a partir del codigo de src/. Uso: node build_workflow.js
//
// Una sola cadena para los tres disparadores:
//   Cada dia 07:30 / Webhook JSON / Webhook pagina web
//     -> Configuracion -> Open-Meteo API -> Generar parte -> Generar respuesta -> Responder
//                                                             \-> Preparar correo -> Enviar correo
// "Responder" envia JSON o HTML segun el webhook que se llamo. En la ejecucion programada
// no hay nadie esperando respuesta y ese nodo no hace nada.
// "Preparar correo" solo deja pasar la ejecucion diaria con alertas (ver src/preparar_correo.js).
// "Enviar correo" necesita una credencial SMTP creada en n8n (no va en el flujo exportado), por eso
// viene desactivado: n8n no deja publicar un flujo con un nodo activo sin su credencial. Asi el
// proyecto funciona nada mas importarlo; el correo se activa a mano cuando se configura.
const fs = require('fs');
const leer = f => fs.readFileSync(`src/${f}`, 'utf8');

const code = (id, name, archivo, pos, extra = {}) => ({
  parameters: { jsCode: leer(archivo) }, id, name, type: 'n8n-nodes-base.code', typeVersion: 2, position: pos, ...extra });
const webhook = (id, webhookId, name, path, pos) => ({
  parameters: { httpMethod: 'GET', path, responseMode: 'responseNode', options: {} },
  id, webhookId, name, type: 'n8n-nodes-base.webhook', typeVersion: 2, position: pos });
const ES_WEB = "$('Webhook pagina web').isExecuted";

const wf = {
  name: 'Parte de nieve Formigal-Panticosa',
  nodes: [
    { parameters: { rule: { interval: [{ triggerAtHour: 7, triggerAtMinute: 30 }] } }, id: 'a1', name: 'Cada dia 07:30', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [0, 0] },
    webhook('a2', '6f0c2b1e-4a7d-4c1b-9e3a-2d5f8a1c7b01', 'Webhook JSON', 'parte-nieve', [0, 200]),
    webhook('b1', '9a3e5d72-1b8c-4f6e-a2d4-7c0b3e9f5a12', 'Webhook pagina web', 'parte-nieve-web', [0, 400]),
    code('c1', 'Configuracion', 'configuracion.js', [260, 200]),
    { parameters: {
        url: 'https://api.open-meteo.com/v1/forecast', sendQuery: true,
        queryParameters: { parameters: [
          { name: 'latitude', value: '={{ $json.latitud }}' }, { name: 'longitude', value: '={{ $json.longitud }}' },
          { name: 'elevation', value: '={{ $json.altitud }}' },
          { name: 'daily', value: 'temperature_2m_max,temperature_2m_min,snowfall_sum,wind_gusts_10m_max' },
          { name: 'timezone', value: 'Europe/Madrid' }, { name: 'forecast_days', value: '3' } ] },
        options: {} },
      id: 'a3', name: 'Open-Meteo API', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [520, 200],
      retryOnFail: true, maxTries: 3, waitBetweenTries: 2000, onError: 'continueRegularOutput' },
    // Si falla (API caida y sin datos guardados), sigue con { error } para que "Generar respuesta" muestre un aviso.
    code('a4', 'Generar parte', 'generar_parte.js', [780, 200], { onError: 'continueRegularOutput' }),
    code('b4', 'Generar respuesta', 'generar_respuesta.js', [1040, 200]),
    { parameters: {
        respondWith: 'text',
        responseBody: `={{ ${ES_WEB} ? $json.html : JSON.stringify($json.parte, null, 2) }}`,
        options: {
          responseCode: '={{ $json.sinDatos ? 503 : 200 }}',
          responseHeaders: { entries: [{ name: 'Content-Type', value: `={{ ${ES_WEB} ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8' }}` }] } } },
      id: 'b5', name: 'Responder', type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.1, position: [1300, 200] },
    code('m1', 'Preparar correo', 'preparar_correo.js', [1300, 400]),
    { parameters: {
        fromEmail: '={{ $json.de }}', toEmail: '={{ $json.para }}', subject: '={{ $json.asunto }}',
        emailFormat: 'both', text: '={{ $json.texto }}', html: '={{ $json.html }}',
        options: { appendAttribution: false } },
      id: 'm2', name: 'Enviar correo', type: 'n8n-nodes-base.emailSend', typeVersion: 2.1, position: [1560, 400], disabled: true },
  ],
  connections: {
    'Cada dia 07:30': { main: [[{ node: 'Configuracion', type: 'main', index: 0 }]] },
    'Webhook JSON': { main: [[{ node: 'Configuracion', type: 'main', index: 0 }]] },
    'Webhook pagina web': { main: [[{ node: 'Configuracion', type: 'main', index: 0 }]] },
    'Configuracion': { main: [[{ node: 'Open-Meteo API', type: 'main', index: 0 }]] },
    'Open-Meteo API': { main: [[{ node: 'Generar parte', type: 'main', index: 0 }]] },
    'Generar parte': { main: [[{ node: 'Generar respuesta', type: 'main', index: 0 }]] },
    'Generar respuesta': { main: [[{ node: 'Responder', type: 'main', index: 0 }, { node: 'Preparar correo', type: 'main', index: 0 }]] },
    'Preparar correo': { main: [[{ node: 'Enviar correo', type: 'main', index: 0 }]] },
  },
  settings: { executionOrder: 'v1' },
};
fs.writeFileSync('workflow_parte_nieve.json', JSON.stringify(wf, null, 2));
console.log('workflow_parte_nieve.json generado');
