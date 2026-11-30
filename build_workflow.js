// Genera workflow_parte_nieve.json a partir del codigo de src/. Uso: node build_workflow.js
//
// Una sola cadena para los cuatro disparadores:
//   Cada dia 07:30 / Webhook JSON / Webhook pagina web / Webhook probar correo
//     -> Configuracion -> Open-Meteo API -> Generar parte -> Preparar IA -> Generar respuesta
//          -> Responder                                   (1.o: la pagina contesta ya, sin esperar a la IA)
//          -> Preparar historico -> Guardar historico     (2.o: PostgreSQL, tabla dia_meteo)
//               -> Preparar AEMET -> AEMET pedir -> AEMET datos -> Combinar AEMET -> Guardar AEMET
//                  (con clave de AEMET, cada 6 h: mediciones de la estacion para los dias pasados)
//          -> ¿Llamar a la IA? -> ¿Claude u Ollama? -> Claude API | Ollama local -> Validar IA
//                              \-> (no) ------------------------------------------> Validar IA
//             -> Preparar correo -> Enviar correo        (3.o: el correo ya lleva el resumen)
// La pagina NO espera a la IA: muestra el resumen guardado para esta situacion o "se esta redactando".
// La IA trabaja despues de responder y guarda el texto para la siguiente visita. "Responder" esta mas
// arriba que "¿Llamar a la IA?" en el lienzo: n8n (executionOrder v1) ejecuta las ramas de arriba a abajo.
// "Preparar IA" / "Claude API" u "Ollama local" / "Validar IA": resumen con IA (salida estructurada),
// validado en codigo. Proveedor con IA_PROVEEDOR. Si no hay IA o algo falla, el parte sale igual.
// "Preparar correo" solo deja pasar la ejecucion diaria con alertas o el webhook de prueba.
// "Responder" envia JSON o HTML segun el webhook. En la ejecucion programada no hay nadie esperando
// respuesta y ese nodo no hace nada.
// Historico (consulta): Webhook historico / Webhook historico web -> Configuracion historico ->
//   Leer historico (PostgreSQL) -> Generar historico (pagina con grafico o JSON) -> Responder historico
// Estado: Webhook estado -> Configuracion estado -> Generar estado -> Responder estado
//   (lo que cada nodo apunta con anotarEstado; lo consulta la vigilancia diaria)
// Si una ejecucion falla de verdad, n8n lanza el flujo de vigilancia (settings.errorWorkflow).
// "Enviar correo" y "Claude API" usan credenciales que crea docker/init.sh al arrancar (sin secretos aqui).
const fs = require('fs');
// Cada nodo Code lleva delante las funciones comunes (src/comun.js): una sola copia de lo compartido.
const COMUN = fs.readFileSync('src/comun.js', 'utf8');
const leer = f => `${COMUN}\n${fs.readFileSync(`src/${f}`, 'utf8')}`;

const code = (id, name, archivo, pos, extra = {}) => ({
  parameters: { jsCode: leer(archivo) }, id, name, type: 'n8n-nodes-base.code', typeVersion: 2, position: pos, ...extra });
const webhook = (id, webhookId, name, path, pos) => ({
  parameters: { httpMethod: 'GET', path, responseMode: 'responseNode', options: {} },
  id, webhookId, name, type: 'n8n-nodes-base.webhook', typeVersion: 2, position: pos });
const ES_WEB = "$('Webhook pagina web').isExecuted";
const ES_PRUEBA = "$('Webhook probar correo').isExecuted";
// Nodo IF de n8n con una condicion booleana o de texto sobre el item.
const condicion = (nodeId, id, name, leftValue, operator, rightValue, pos) => ({
  parameters: {
    conditions: {
      options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
      conditions: [{ id, leftValue, rightValue, operator }],
      combinator: 'and' },
    options: {} },
  id: nodeId, name, type: 'n8n-nodes-base.if', typeVersion: 2.2, position: pos });
// Respuesta del webhook de prueba (se responde antes de enviar): si se va a enviar el correo, a quien, y el parte.
const RESPUESTA_PRUEBA = "{ correo: $json.correoPrueba, ver_correos: 'http://localhost:8025 (si usas Mailpit)', parte: $json.parte }";
// La rama de IA va despues de "Generar respuesta": lee lo que preparo "Preparar IA".
const PREP = "$('Preparar IA').first().json";
// Inserta o actualiza todos los dias de una vez: $2 es un JSON con las filas (un valor aunque tenga comas).
const SQL_GUARDAR = `INSERT INTO dia_meteo (estacion, fecha, tipo, tmin, tmax, nieve_cm, racha_kmh, alertas, actualizado)
SELECT $1, f.fecha, f.tipo, f.tmin, f.tmax, f.nieve_cm, f.racha_kmh, f.alertas, now()
FROM jsonb_to_recordset($2::jsonb) AS f(fecha date, tipo text, tmin numeric, tmax numeric, nieve_cm numeric, racha_kmh numeric, alertas jsonb)
ON CONFLICT (estacion, fecha) DO UPDATE SET
  tipo = EXCLUDED.tipo, tmin = EXCLUDED.tmin, tmax = EXCLUDED.tmax, nieve_cm = EXCLUDED.nieve_cm,
  racha_kmh = EXCLUDED.racha_kmh, alertas = EXCLUDED.alertas, actualizado = now()
WHERE dia_meteo.tipo <> 'medido';`; // un dia medido por la estacion no lo pisa el modelo
// Dias medidos por AEMET (insertar o actualizar), con la precipitacion y de donde sale cada valor.
const SQL_AEMET = `INSERT INTO dia_meteo (estacion, fecha, tipo, tmin, tmax, nieve_cm, racha_kmh, precip_mm, alertas, fuentes, actualizado)
SELECT $1, f.fecha, f.tipo, f.tmin, f.tmax, f.nieve_cm, f.racha_kmh, f.precip_mm, f.alertas, f.fuentes, now()
FROM jsonb_to_recordset($2::jsonb) AS f(fecha date, tipo text, tmin numeric, tmax numeric, nieve_cm numeric, racha_kmh numeric, precip_mm numeric, alertas jsonb, fuentes jsonb)
ON CONFLICT (estacion, fecha) DO UPDATE SET
  tipo = EXCLUDED.tipo, tmin = EXCLUDED.tmin, tmax = EXCLUDED.tmax, nieve_cm = EXCLUDED.nieve_cm,
  racha_kmh = EXCLUDED.racha_kmh, precip_mm = EXCLUDED.precip_mm, alertas = EXCLUDED.alertas,
  fuentes = EXCLUDED.fuentes, actualizado = now();`;
// Los ultimos 30 dias y la prevision, en una sola fila (json_agg): asi nunca devuelve "cero filas" y las
// fechas salen como texto (sin conversiones de zona horaria) y los numeros como numeros.
const SQL_LEER = `SELECT coalesce(json_agg(json_build_object(
  'fecha', to_char(fecha, 'YYYY-MM-DD'), 'tipo', tipo, 'tmin', tmin::float8, 'tmax', tmax::float8,
  'nieve_cm', nieve_cm::float8, 'racha_kmh', racha_kmh::float8, 'precip_mm', precip_mm::float8,
  'alertas', alertas, 'fuentes', fuentes) ORDER BY fecha), '[]'::json) AS dias
FROM dia_meteo
WHERE estacion = $1 AND fecha >= current_date - 30;`;
const ES_HISTORICO_WEB = "$('Webhook historico web').isExecuted";
const POSTGRES = { postgres: { id: 'PostgresParte001', name: 'PostgreSQL parte de nieve' } };

const wf = {
  // Id fijo: docker/init.sh lo importa en cada arranque y asi se actualiza en vez de duplicarse.
  id: 'ParteNieveFormig',
  name: 'Parte de nieve Formigal-Panticosa',
  nodes: [
    { parameters: { rule: { interval: [{ triggerAtHour: 7, triggerAtMinute: 30 }] } }, id: 'a1', name: 'Cada dia 07:30', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [0, 0] },
    webhook('a2', '6f0c2b1e-4a7d-4c1b-9e3a-2d5f8a1c7b01', 'Webhook JSON', 'parte-nieve', [0, 200]),
    webhook('b1', '9a3e5d72-1b8c-4f6e-a2d4-7c0b3e9f5a12', 'Webhook pagina web', 'parte-nieve-web', [0, 400]),
    webhook('p1', '3c8d1f64-7e2a-4b59-8f1d-6a0e2c4b9d33', 'Webhook probar correo', 'parte-nieve-probar-correo', [0, 600]),
    code('c1', 'Configuracion', 'configuracion.js', [260, 300]),
    // Historico: su propia cadena (mismo codigo de configuracion)
    webhook('w5', '5b2e9d18-6c4a-4f73-9e0b-8a1d3c7f2e64', 'Webhook historico', 'parte-nieve-historico', [0, 900]),
    webhook('w6', 'e8c41a07-3d5f-4b26-a9e1-6f0b2d8c4a95', 'Webhook historico web', 'parte-nieve-historico-web', [0, 1100]),
    code('c2', 'Configuracion historico', 'configuracion.js', [260, 1000]),
    { parameters: {
        operation: 'executeQuery', query: SQL_LEER,
        options: { queryReplacement: '={{ $json.estacion }}' } },
      id: 'h3', name: 'Leer historico', type: 'n8n-nodes-base.postgres', typeVersion: 2.8, position: [520, 1000],
      credentials: POSTGRES, alwaysOutputData: true,
      // Si la base de datos falla, "Generar historico" muestra un aviso (503) en vez de un error de n8n.
      onError: 'continueRegularOutput' },
    code('e1', 'Preparar AEMET', 'preparar_aemet.js', [2080, 350]),
    // AEMET a veces tarda: 60 s y hasta 3 intentos (va despues de responder, nadie espera).
    { parameters: { url: '={{ $json.url }}', authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth',
        options: { timeout: 60000 } },
      id: 'e2', name: 'AEMET pedir', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [2340, 350],
      credentials: { httpHeaderAuth: { id: 'AemetParteNieve1', name: 'AEMET OpenData' } },
      retryOnFail: true, maxTries: 3, waitBetweenTries: 5000, onError: 'continueRegularOutput' },
    // AEMET responde en dos pasos: la primera respuesta trae la direccion ("datos") de donde descargar los datos.
    { parameters: { url: '={{ $json.datos }}', options: { timeout: 60000 } },
      id: 'e3', name: 'AEMET datos', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [2600, 350],
      retryOnFail: true, maxTries: 3, waitBetweenTries: 5000, onError: 'continueRegularOutput' },
    code('e4', 'Combinar AEMET', 'combinar_aemet.js', [2860, 350]),
    { parameters: {
        operation: 'executeQuery', query: SQL_AEMET,
        options: { queryReplacement: '={{ $json.estacion }},{{ JSON.stringify($json.filas) }}' } },
      id: 'e5', name: 'Guardar AEMET', type: 'n8n-nodes-base.postgres', typeVersion: 2.8, position: [3120, 350],
      credentials: POSTGRES, onError: 'continueRegularOutput' },
    webhook('w7', '0d6a3f91-5c2e-4b8d-a7f4-9e1c3b5d7a26', 'Webhook estado', 'parte-nieve-estado', [0, 1400]),
    code('s1', 'Configuracion estado', 'configuracion.js', [260, 1400]),
    code('s2', 'Generar estado', 'generar_estado.js', [520, 1400]),
    { parameters: { respondWith: 'text', responseBody: '={{ JSON.stringify($json, null, 2) }}',
        options: { responseHeaders: { entries: [{ name: 'Content-Type', value: 'application/json; charset=utf-8' }] } } },
      id: 's3', name: 'Responder estado', type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.1, position: [780, 1400] },
    code('h4', 'Generar historico', 'generar_historico.js', [780, 1000]),
    { parameters: {
        respondWith: 'text',
        responseBody: `={{ ${ES_HISTORICO_WEB} ? $json.html : JSON.stringify($json.historico, null, 2) }}`,
        options: {
          responseCode: '={{ $json.sinDatos ? 503 : 200 }}',
          responseHeaders: { entries: [{ name: 'Content-Type', value: `={{ ${ES_HISTORICO_WEB} ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8' }}` }] } } },
      id: 'h5', name: 'Responder historico', type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.1, position: [1040, 1000] },
    { parameters: {
        url: 'https://api.open-meteo.com/v1/forecast', sendQuery: true,
        queryParameters: { parameters: [
          { name: 'latitude', value: '={{ $json.latitud }}' }, { name: 'longitude', value: '={{ $json.longitud }}' },
          { name: 'elevation', value: '={{ $json.altitud }}' },
          { name: 'daily', value: 'temperature_2m_max,temperature_2m_min,snowfall_sum,wind_gusts_10m_max' },
          { name: 'timezone', value: 'Europe/Madrid' }, { name: 'forecast_days', value: '3' },
          // Los 30 dias anteriores tambien: van al historico (PostgreSQL); el parte es de hoy en adelante.
          { name: 'past_days', value: '30' } ] },
        // Sin timeout, n8n espera hasta 5 minutos por intento (15 con los reintentos). Con 10 s, si la
        // API no responde se pasa a los datos de respaldo en ~35 s como mucho.
        options: { timeout: 10000 } },
      id: 'a3', name: 'Open-Meteo API', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [520, 300],
      retryOnFail: true, maxTries: 3, waitBetweenTries: 2000, onError: 'continueRegularOutput' },
    // Si falla (API caida y sin datos guardados), sigue con { error } para que "Generar respuesta" muestre un aviso.
    code('a4', 'Generar parte', 'generar_parte.js', [780, 300], { onError: 'continueRegularOutput' }),
    code('i1', 'Preparar IA', 'preparar_ia.js', [1040, 300]),
    code('b4', 'Generar respuesta', 'generar_respuesta.js', [1300, 300]),
    condicion('i2', '7d1f3a52-9c4e-4b8a-a6f2-1e0d5c3b9a71', '¿Llamar a la IA?', `={{ ${PREP}.llamar }}`,
      { type: 'boolean', operation: 'true', singleValue: true }, '', [1560, 500]),
    condicion('i5', '4e2b8c61-0f3d-4a97-b5c8-2d9e1a7f6b40', '¿Claude u Ollama?', `={{ ${PREP}.proveedor }}`,
      { type: 'string', operation: 'equals' }, 'anthropic', [1820, 400]),
    { parameters: {
        method: 'POST', url: 'https://api.anthropic.com/v1/messages',
        authentication: 'predefinedCredentialType', nodeCredentialType: 'anthropicApi',
        sendHeaders: true,
        headerParameters: { parameters: [
          { name: 'anthropic-version', value: '2026-10-21' },
          { name: 'anthropic-beta', value: 'server-side-fallback-2026-07-01' } ] },
        sendBody: true, specifyBody: 'json', jsonBody: `={{ JSON.stringify(${PREP}.peticion) }}`,
        // 30 s y un solo intento (la pagina ya ha respondido; esto solo retrasa el correo). Los fallos no
        // se guardan, asi que la siguiente visita lo vuelve a intentar.
        options: { timeout: 30000 } },
      id: 'i3', name: 'Claude API', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [2080, 300],
      credentials: { anthropicApi: { id: 'AnthropicParte01', name: 'Anthropic parte de nieve' } },
      // Si la API falla o tarda mas de 30 s, sigue con { error } y "Validar IA" deja el parte sin resumen.
      onError: 'continueRegularOutput' },
    { parameters: {
        method: 'POST', url: `={{ ${PREP}.url }}`,
        sendBody: true, specifyBody: 'json', jsonBody: `={{ JSON.stringify(${PREP}.peticion) }}`,
        // Un modelo local sin tarjeta grafica tarda: hasta 3 minutos (la primera vez lo carga en memoria).
        options: { timeout: 180000 } },
      id: 'i6', name: 'Ollama local', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [2080, 500],
      onError: 'continueRegularOutput' },
    code('i4', 'Validar IA', 'validar_ia.js', [2340, 500]),
    code('h1', 'Preparar historico', 'preparar_historico.js', [1560, 350]),
    { parameters: {
        operation: 'executeQuery', query: SQL_GUARDAR,
        options: { queryReplacement: '={{ $json.estacion }},{{ JSON.stringify($json.filas) }}' } },
      id: 'h2', name: 'Guardar historico', type: 'n8n-nodes-base.postgres', typeVersion: 2.8, position: [1820, 350],
      credentials: POSTGRES,
      alwaysOutputData: true, // aunque el INSERT no devuelva filas, sigue a "Preparar AEMET"
      // Si la base de datos falla, el parte ya ha salido: no se corta la ejecucion (IA y correo siguen).
      onError: 'continueRegularOutput' },
    { parameters: {
        respondWith: 'text',
        responseBody: `={{ ${ES_WEB} ? $json.html : JSON.stringify(${ES_PRUEBA} ? ${RESPUESTA_PRUEBA} : $json.parte, null, 2) }}`,
        options: {
          responseCode: '={{ $json.sinDatos ? 503 : 200 }}',
          responseHeaders: { entries: [{ name: 'Content-Type', value: `={{ ${ES_WEB} ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8' }}` }] } } },
      id: 'b5', name: 'Responder', type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.1, position: [1560, 200] },
    code('m1', 'Preparar correo', 'preparar_correo.js', [2600, 500]),
    { parameters: {
        fromEmail: '={{ $json.de }}', toEmail: '={{ $json.para }}', subject: '={{ $json.asunto }}',
        emailFormat: 'both', text: '={{ $json.texto }}', html: '={{ $json.html }}',
        options: { appendAttribution: false } },
      id: 'm2', name: 'Enviar correo', type: 'n8n-nodes-base.emailSend', typeVersion: 2.1, position: [2860, 500],
      credentials: { smtp: { id: 'SmtpParteNieve01', name: 'SMTP parte de nieve' } } },
  ],
  connections: {
    'Cada dia 07:30': { main: [[{ node: 'Configuracion', type: 'main', index: 0 }]] },
    'Webhook JSON': { main: [[{ node: 'Configuracion', type: 'main', index: 0 }]] },
    'Webhook pagina web': { main: [[{ node: 'Configuracion', type: 'main', index: 0 }]] },
    'Webhook probar correo': { main: [[{ node: 'Configuracion', type: 'main', index: 0 }]] },
    'Configuracion': { main: [[{ node: 'Open-Meteo API', type: 'main', index: 0 }]] },
    'Open-Meteo API': { main: [[{ node: 'Generar parte', type: 'main', index: 0 }]] },
    'Generar parte': { main: [[{ node: 'Preparar IA', type: 'main', index: 0 }]] },
    'Preparar IA': { main: [[{ node: 'Generar respuesta', type: 'main', index: 0 }]] },
    'Generar respuesta': { main: [[
      { node: 'Responder', type: 'main', index: 0 },
      { node: 'Preparar historico', type: 'main', index: 0 },
      { node: '¿Llamar a la IA?', type: 'main', index: 0 } ]] },
    'Preparar historico': { main: [[{ node: 'Guardar historico', type: 'main', index: 0 }]] },
    'Guardar historico': { main: [[{ node: 'Preparar AEMET', type: 'main', index: 0 }]] },
    'Preparar AEMET': { main: [[{ node: 'AEMET pedir', type: 'main', index: 0 }]] },
    'AEMET pedir': { main: [[{ node: 'AEMET datos', type: 'main', index: 0 }]] },
    'AEMET datos': { main: [[{ node: 'Combinar AEMET', type: 'main', index: 0 }]] },
    'Combinar AEMET': { main: [[{ node: 'Guardar AEMET', type: 'main', index: 0 }]] },
    'Webhook estado': { main: [[{ node: 'Configuracion estado', type: 'main', index: 0 }]] },
    'Configuracion estado': { main: [[{ node: 'Generar estado', type: 'main', index: 0 }]] },
    'Generar estado': { main: [[{ node: 'Responder estado', type: 'main', index: 0 }]] },
    'Webhook historico': { main: [[{ node: 'Configuracion historico', type: 'main', index: 0 }]] },
    'Webhook historico web': { main: [[{ node: 'Configuracion historico', type: 'main', index: 0 }]] },
    'Configuracion historico': { main: [[{ node: 'Leer historico', type: 'main', index: 0 }]] },
    'Leer historico': { main: [[{ node: 'Generar historico', type: 'main', index: 0 }]] },
    'Generar historico': { main: [[{ node: 'Responder historico', type: 'main', index: 0 }]] },
    '¿Llamar a la IA?': { main: [
      [{ node: '¿Claude u Ollama?', type: 'main', index: 0 }],
      [{ node: 'Validar IA', type: 'main', index: 0 }] ] },
    '¿Claude u Ollama?': { main: [
      [{ node: 'Claude API', type: 'main', index: 0 }],
      [{ node: 'Ollama local', type: 'main', index: 0 }] ] },
    'Claude API': { main: [[{ node: 'Validar IA', type: 'main', index: 0 }]] },
    'Ollama local': { main: [[{ node: 'Validar IA', type: 'main', index: 0 }]] },
    'Validar IA': { main: [[{ node: 'Preparar correo', type: 'main', index: 0 }]] },
    'Preparar correo': { main: [[{ node: 'Enviar correo', type: 'main', index: 0 }]] },
  },
  // Si una ejecucion falla de verdad, n8n lanza el flujo de vigilancia
  settings: { executionOrder: 'v1', errorWorkflow: 'ParteNieveVigila' },
};

// ---------- Disposicion en el lienzo ----------
// Todas las posiciones en una tabla, por carriles, para que el editor de n8n se lea de un vistazo.
// Ojo: en "Generar respuesta", n8n ejecuta las ramas de arriba a abajo, asi que Responder (arriba) va
// antes que el historico, y el historico antes que la IA (abajo). Un test comprueba ese orden y que
// ningun nodo se solape con otro.
const X = i => 240 + i * 220;               // columnas
const POSICIONES = {
  // Carril 1: el parte (y respuesta inmediata)
  'Cada dia 07:30': [0, 40], 'Webhook JSON': [0, 180], 'Webhook pagina web': [0, 320], 'Webhook probar correo': [0, 460],
  'Configuracion': [X(0), 250], 'Open-Meteo API': [X(1), 250], 'Generar parte': [X(2), 250],
  'Preparar IA': [X(3), 250], 'Generar respuesta': [X(4), 250], 'Responder': [X(5), 100],
  // Carril 2: historico en PostgreSQL y mediciones de AEMET
  'Preparar historico': [X(5), 300], 'Guardar historico': [X(6), 300], 'Preparar AEMET': [X(7), 300],
  'AEMET pedir': [X(8), 300], 'AEMET datos': [X(9), 300], 'Combinar AEMET': [X(10), 300], 'Guardar AEMET': [X(11), 300],
  // Carril 3: resumen con IA y correo
  '¿Llamar a la IA?': [X(5), 610], '¿Claude u Ollama?': [X(6), 560], 'Claude API': [X(7), 470], 'Ollama local': [X(7), 660],
  'Validar IA': [X(8), 610], 'Preparar correo': [X(9), 610], 'Enviar correo': [X(10), 610],
  // Carril 4: consulta del historico
  'Webhook historico': [0, 860], 'Webhook historico web': [0, 1000], 'Configuracion historico': [X(0), 930],
  'Leer historico': [X(1), 930], 'Generar historico': [X(2), 930], 'Responder historico': [X(3), 930],
  // Carril 5: estado (para la vigilancia)
  'Webhook estado': [0, 1260], 'Configuracion estado': [X(0), 1260], 'Generar estado': [X(1), 1260], 'Responder estado': [X(2), 1260],
};
for (const n of wf.nodes) {
  if (!POSICIONES[n.name]) throw new Error(`Falta la posicion de "${n.name}" en POSICIONES`);
  n.position = POSICIONES[n.name];
}
// Notas en el lienzo: que es cada carril
const nota = (id, texto, [x, y], [ancho, alto], color) => ({ parameters: { content: texto, width: ancho, height: alto, color },
  id, name: `Nota ${id}`, type: 'n8n-nodes-base.stickyNote', typeVersion: 1, position: [x, y] });
// Titulos pequenos para cada carril, sin tapar ningun nodo (un test lo comprueba)
wf.nodes.push(
  nota('n1', '## 1 · El parte\nCada día a las 07:30 o por webhook: Open-Meteo, alertas y **respuesta inmediata**. Todo lo que hay a la derecha de *Generar respuesta* va después de responder: nadie espera.', [-60, -170], [1500, 150], 1),
  nota('n2', '## 2 · Histórico y AEMET\nGuarda los días en PostgreSQL y, con clave de AEMET (cada 6 h), las mediciones de la estación de Formigal.', [X(6) - 40, 150], [1260, 130], 5),
  nota('n3', '## 3 · Resumen con IA y correo\nClaude u Ollama redactan el resumen; *Validar IA* lo comprueba; el correo de alertas sale con él.', [X(5) - 40, 800], [1300, 130], 4),
  nota('n4', '## 4 · Consulta del histórico\nPágina con gráfico y JSON, leídos de PostgreSQL.', [-60, 730], [1000, 120], 6),
  nota('n5', '## 5 · Estado\nCómo está cada parte; lo consulta la vigilancia cada mañana.', [-60, 1130], [800, 120], 2),
);
fs.writeFileSync('workflow_parte_nieve.json', JSON.stringify(wf, null, 2));
console.log('workflow_parte_nieve.json generado');

// ---------- Flujo de vigilancia ----------
//   Error en el parte (n8n lo lanza si una ejecucion del parte falla) -> Configuracion fallo -> Aviso de fallo -> Enviar aviso
//   Cada dia 08:00 -> Configuracion estado diario -> Consultar estado -> Aviso de problemas -> Enviar aviso
// Va aparte porque n8n solo lanza un "flujo de errores" que sea otro flujo; y asi la vigilancia no depende
// de que el flujo del parte este sano. Los avisos usan la misma credencial SMTP que el parte.
const vigilancia = {
  id: 'ParteNieveVigila',
  name: 'Vigilancia del parte de nieve',
  nodes: [
    { parameters: {}, id: 'v1', name: 'Error en el parte', type: 'n8n-nodes-base.errorTrigger', typeVersion: 1, position: [0, 0] },
    code('v2', 'Configuracion fallo', 'config_avisos.js', [260, 0]),
    code('v3', 'Aviso de fallo', 'aviso_fallo.js', [520, 0]),
    { parameters: { rule: { interval: [{ triggerAtHour: 8, triggerAtMinute: 0 }] } }, id: 'v4', name: 'Cada dia 08:00',
      type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [0, 250] },
    code('v5', 'Configuracion estado diario', 'config_avisos.js', [260, 250]),
    // El propio n8n, desde dentro del contenedor (puerto interno 5678)
    { parameters: { url: 'http://localhost:5678/webhook/parte-nieve-estado', options: { timeout: 30000 } },
      id: 'v6', name: 'Consultar estado', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [520, 250],
      retryOnFail: true, maxTries: 3, waitBetweenTries: 5000, onError: 'continueRegularOutput' },
    code('v7', 'Aviso de problemas', 'aviso_estado.js', [780, 250]),
    { parameters: { fromEmail: '={{ $json.de }}', toEmail: '={{ $json.para }}', subject: '={{ $json.asunto }}',
        emailFormat: 'text', text: '={{ $json.texto }}', options: { appendAttribution: false } },
      id: 'v8', name: 'Enviar aviso', type: 'n8n-nodes-base.emailSend', typeVersion: 2.1, position: [1040, 125],
      credentials: { smtp: { id: 'SmtpParteNieve01', name: 'SMTP parte de nieve' } } },
  ],
  connections: {
    'Error en el parte': { main: [[{ node: 'Configuracion fallo', type: 'main', index: 0 }]] },
    'Configuracion fallo': { main: [[{ node: 'Aviso de fallo', type: 'main', index: 0 }]] },
    'Aviso de fallo': { main: [[{ node: 'Enviar aviso', type: 'main', index: 0 }]] },
    'Cada dia 08:00': { main: [[{ node: 'Configuracion estado diario', type: 'main', index: 0 }]] },
    'Configuracion estado diario': { main: [[{ node: 'Consultar estado', type: 'main', index: 0 }]] },
    'Consultar estado': { main: [[{ node: 'Aviso de problemas', type: 'main', index: 0 }]] },
    'Aviso de problemas': { main: [[{ node: 'Enviar aviso', type: 'main', index: 0 }]] },
  },
  settings: { executionOrder: 'v1' },
};
vigilancia.nodes.push(
  nota('n1', '## Si el parte falla\nn8n lanza este flujo cuando una ejecución del parte falla de verdad, y avisa por correo con el nodo y el error.', [-60, -160], [900, 130], 3),
  nota('n2', '## Cada mañana\nConsulta el estado del parte y, si algo está fallando, avisa por correo.', [-60, 120], [900, 110], 4),
);
fs.writeFileSync('workflow_vigilancia.json', JSON.stringify(vigilancia, null, 2));
console.log('workflow_vigilancia.json generado');
