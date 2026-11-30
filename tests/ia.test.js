// Resumen con IA (Claude y Ollama): petición, validación y fallos
// Ejecutar: node --test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const {
  ejecutarNodo,
  datos,
  ENV_CORREO,
  ENV_IA,
  parteFijo,
  prepararIa,
  respuestaApi,
  validarIa,
  TRANQUILO,
  motivoCon,
  ENV_OLLAMA,
  respuestaOllama,
} = require('./ayuda');

test('IA: sin clave no se llama a la API y el motivo lo dice', () => {
  const prep = prepararIa(parteFijo(0, 30, -3), {}, {});
  assert.strictEqual(prep.llamar, false);
  assert.deepStrictEqual(prep.ia, { disponible: false, motivo: 'no hay clave de la API de Anthropic (ANTHROPIC_API_KEY)' });
  const r = validarIa(prep, prep); // "Validar IA" recibe la salida de "Preparar IA"
  assert.strictEqual(r.ia.disponible, false);
  assert.strictEqual(r.dias.length, 1); // el parte sale entero
});

test('IA: con clave prepara una peticion con salida estructurada', () => {
  const prep = prepararIa(parteFijo(14, 85, -12));
  assert.strictEqual(prep.llamar, true);
  const q = prep.peticion;
  assert.strictEqual(q.model, 'claude-opus-5-5');
  assert.strictEqual(q.fallbacks, 'default');
  assert.strictEqual(q.output_config.effort, 'low');
  assert.strictEqual(q.output_config.format.type, 'json_schema');
  const esquema = q.output_config.format.schema;
  assert.deepStrictEqual(esquema.required, ['titular', 'resumen', 'nivel', 'recomendaciones']);
  assert.strictEqual(esquema.additionalProperties, false);
  assert.deepStrictEqual(esquema.properties.nivel.enum, ['tranquilo', 'precaucion', 'peligro']);
  const datos = JSON.parse(q.messages[0].content);
  assert.strictEqual(datos.dias[0].dia_semana, 'domingo');
  assert.strictEqual(datos.dias[0].alertas.length, 3);
  assert.strictEqual(datos.hay_alertas, true);
  assert.ok(!('thinking' in q), 'Opus 5.5: thinking se omite (adaptativo por defecto)');
});

test('IA: el modelo es configurable con IA_MODELO', () => {
  const prep = prepararIa(parteFijo(0, 30, -3), {}, { ...ENV_IA, IA_MODELO: 'claude-sonnet-5-5' });
  assert.strictEqual(prep.peticion.model, 'claude-sonnet-5-5');
});

test('IA: si el parte no tiene datos (API del tiempo caida), no se llama', () => {
  const prep = prepararIa({ error: 'Open-Meteo no responde' });
  assert.strictEqual(prep.llamar, false);
  assert.deepStrictEqual(validarIa(prep, prep), { error: 'Open-Meteo no responde' });
});

test('IA: respuesta correcta -> resumen disponible y guardado', () => {
  const memoria = {};
  const prep = prepararIa(parteFijo(0, 30, -3), memoria);
  const r = validarIa(prep, respuestaApi(TRANQUILO), memoria);
  assert.strictEqual(r.ia.disponible, true);
  assert.strictEqual(r.ia.titular, TRANQUILO.titular);
  assert.strictEqual(r.ia.modelo, 'claude-opus-5-5');
  assert.strictEqual(r.dias.length, 1);
  assert.ok(memoria.ia && memoria.ia.resultado.disponible);
});

test('IA: mismos datos -> se reutiliza el texto guardado sin llamar a la API', () => {
  const memoria = {};
  validarIa(prepararIa(parteFijo(0, 30, -3), memoria), respuestaApi(TRANQUILO), memoria);
  const prep = prepararIa(parteFijo(0, 30, -3), memoria);
  assert.strictEqual(prep.llamar, false);
  assert.strictEqual(prep.ia.guardado, true);
  // Si cambian los datos, se vuelve a pedir
  assert.strictEqual(prepararIa(parteFijo(0, 35, -3), memoria).llamar, true);
});

test('IA: errores de la API -> el parte sale sin resumen y con el motivo', () => {
  const p = parteFijo(0, 30, -3);
  // Formato real de n8n (capturado con una clave falsa contra la API de verdad)
  const error401 = { error: { message: 'Authorization failed - please check your credentials', name: 'NodeApiError', description: 'invalid x-api-key',
    cause: { name: 'AxiosError', message: '401 - "{\\"type\\":\\"error\\",\\"error\\":{\\"type\\":\\"authentication_error\\",\\"message\\":\\"invalid x-api-key\\"}}"' } } };
  assert.strictEqual(motivoCon(p, error401), 'la clave de la API no es válida (HTTP 401)');
  assert.strictEqual(motivoCon(p, { error: { message: 'x', cause: { message: '429 - "{}"' } } }), 'se ha superado el límite de uso de la API o no queda crédito (HTTP 429)');
  assert.strictEqual(motivoCon(p, { error: { message: 'x', cause: { message: '503 - "{}"' } } }), 'la API de Anthropic no está disponible (HTTP 503)');
  assert.strictEqual(motivoCon(p, { error: { message: 'timeout of 30000ms exceeded' } }), 'la API de Anthropic tardó demasiado en responder');
  assert.strictEqual(motivoCon(p, { error: { message: 'algo raro' } }), 'la API de Anthropic no respondió correctamente');
  assert.strictEqual(motivoCon(p, respuestaApi(TRANQUILO, { stop_reason: 'refusal' })), 'el modelo rechazó la petición');
  assert.strictEqual(motivoCon(p, respuestaApi(TRANQUILO, { stop_reason: 'max_tokens' })), 'la respuesta llegó cortada (max_tokens)');
});

test('IA: formato incorrecto -> se rechaza', () => {
  const p = parteFijo(0, 30, -3);
  assert.strictEqual(motivoCon(p, respuestaApi('esto no es json')), 'la respuesta no es un JSON válido');
  assert.match(motivoCon(p, respuestaApi({ ...TRANQUILO, titular: '' })), /titular vacío/);
  assert.match(motivoCon(p, respuestaApi({ ...TRANQUILO, titular: 'x'.repeat(121) })), /demasiado largo/);
  assert.match(motivoCon(p, respuestaApi({ ...TRANQUILO, nivel: 'regular' })), /nivel desconocido/);
  assert.match(motivoCon(p, respuestaApi({ ...TRANQUILO, recomendaciones: [] })), /recomendaciones no válidas/);
  assert.match(motivoCon(p, respuestaApi({ ...TRANQUILO, recomendaciones: ['a', 'b', 'c', 'd'] })), /recomendaciones no válidas/);
  assert.match(motivoCon(p, respuestaApi({ ...TRANQUILO, extra: 'x' })), /campos inesperados: extra/);
});

test('IA: el nivel tiene que cuadrar con las alertas del sistema', () => {
  assert.strictEqual(motivoCon(parteFijo(14, 30, -3), respuestaApi({ ...TRANQUILO, titular: 'Nevada', resumen: 'Llegan 14 cm.' })), 'el texto dice "tranquilo" pero hay alertas');
  assert.strictEqual(motivoCon(parteFijo(0, 30, -3), respuestaApi({ ...TRANQUILO, nivel: 'peligro' })), 'el texto avisa de un peligro, pero no hay alertas');
});

test('IA: cifras inventadas -> se rechaza; las de los datos se aceptan', () => {
  const p = parteFijo(0, 30, -3);
  assert.strictEqual(motivoCon(p, respuestaApi({ ...TRANQUILO, resumen: 'Rachas de 45 km/h y 20 cm de nieve.' })), 'el texto incluye cifras que no están en los datos (45, 20)');
  assert.match(motivoCon(p, respuestaApi({ ...TRANQUILO, recomendaciones: ['Llega antes de las 9.'] })), /\(9\)/);
  // Valores, sus redondeos y valores absolutos, umbrales y el dia del mes estan permitidos
  const ok = validarIa(prepararIa(parteFijo(0, 30.4, -3.6)), respuestaApi({
    ...TRANQUILO, titular: 'Domingo 29 tranquilo', resumen: 'Mínima de 3,6 grados bajo cero (unos 4), rachas de 30 km/h, lejos del umbral de 70.',
  }));
  assert.strictEqual(ok.ia.disponible, true, ok.ia.motivo);
});

test('IA: la pagina muestra el resumen (escapado) o el motivo si no esta disponible', () => {
  const conIa = validarIa(prepararIa(parteFijo(0, 30, -3)), respuestaApi({ ...TRANQUILO, titular: 'Día <b>tranquilo</b>' }));
  const h = ejecutarNodo('generar_respuesta.js', conIa).html;
  assert.ok(h.includes('Resumen redactado con IA'));
  assert.ok(h.includes('Día &lt;b&gt;tranquilo&lt;/b&gt;'));
  assert.ok(h.includes('Redactado por claude-opus-5-5'));
  const sinIa = validarIa(prepararIa(parteFijo(0, 30, -3), {}, {}), prepararIa(parteFijo(0, 30, -3), {}, {}));
  const h2 = ejecutarNodo('generar_respuesta.js', sinIa);
  assert.ok(h2.html.includes('Resumen con IA no disponible: no hay clave'));
  assert.strictEqual(h2.parte.ia.disponible, false); // tambien en el JSON
});

test('IA: el correo incluye el resumen cuando lo hay', () => {
  const conIa = validarIa(prepararIa(parteFijo(14, 30, -3)), respuestaApi({
    titular: 'Nevada fuerte el domingo 29', resumen: 'Se esperan 14 cm de nieve.', nivel: 'precaucion', recomendaciones: ['Lleva cadenas.'],
  }));
  assert.strictEqual(conIa.ia.disponible, true, conIa.ia.motivo);
  const c = ejecutarNodo('preparar_correo.js', conIa, {}, { env: ENV_CORREO, programado: true });
  assert.ok(c.texto.includes('Resumen (redactado con IA): Nevada fuerte el domingo 29'));
  assert.ok(c.html.includes('Lleva cadenas.'));
});

test('IA: el nodo Claude API y la clave', () => {
  const wf = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'workflow_parte_nieve.json'), 'utf8'));
  const n = wf.nodes.find(x => x.name === 'Claude API');
  assert.strictEqual(n.parameters.url, 'https://api.anthropic.com/v1/messages');
  assert.strictEqual(n.parameters.nodeCredentialType, 'anthropicApi');
  assert.deepStrictEqual(n.credentials, { anthropicApi: { id: 'AnthropicParte01', name: 'Anthropic parte de nieve' } });
  const cab = Object.fromEntries(n.parameters.headerParameters.parameters.map(h => [h.name, h.value]));
  assert.strictEqual(cab['anthropic-version'], '2026-10-21');
  assert.strictEqual(cab['anthropic-beta'], 'server-side-fallback-2026-07-01');
  assert.strictEqual(n.onError, 'continueRegularOutput');
  assert.strictEqual(n.parameters.options.timeout, 30000);
  assert.ok(!n.retryOnFail, 'sin reintentos: el peor caso son 30 s, no 60+');
  // La clave nunca esta en el flujo ni llega al servicio n8n: solo n8n-init la recibe
  assert.ok(!fs.readFileSync(path.join(__dirname, '..', 'workflow_parte_nieve.json'), 'utf8').includes('sk-ant'));
  const compose = fs.readFileSync(path.join(__dirname, '..', 'docker-compose.yml'), 'utf8');
  assert.ok(compose.includes('ANTHROPIC_CONFIGURADA=${ANTHROPIC_API_KEY:+true}'));
  assert.strictEqual(compose.match(/ANTHROPIC_API_KEY=/g).length, 1, 'la clave solo se pasa a n8n-init');
  assert.ok(fs.readFileSync(path.join(__dirname, '..', 'docker', 'init.sh'), 'utf8').includes("id: 'AnthropicParte01'"));
});

test('Ollama: no necesita clave y prepara la peticion con el esquema en "format"', () => {
  const prep = prepararIa(parteFijo(0, 30, -3), {}, ENV_OLLAMA);
  assert.strictEqual(prep.llamar, true);
  assert.strictEqual(prep.proveedor, 'ollama');
  assert.strictEqual(prep.url, 'http://ollama:11434/api/chat');
  const q = prep.peticion;
  assert.strictEqual(q.model, 'qwen2.5:3b');
  assert.strictEqual(q.stream, false);
  assert.deepStrictEqual(q.format.required, ['titular', 'resumen', 'nivel', 'recomendaciones']);
  assert.strictEqual(q.messages[0].role, 'system');
  // Mismas instrucciones que para Claude
  const claude = prepararIa(parteFijo(0, 30, -3)).peticion;
  assert.strictEqual(q.messages[0].content, claude.system);
  assert.deepStrictEqual(q.format, claude.output_config.format.schema);
});

test('Ollama: modelo y direccion configurables', () => {
  const prep = prepararIa(parteFijo(0, 30, -3), {}, { ...ENV_OLLAMA, OLLAMA_MODELO: 'llama3.2:3b', OLLAMA_URL: 'http://localhost:11434' });
  assert.strictEqual(prep.peticion.model, 'llama3.2:3b');
  assert.strictEqual(prep.url, 'http://localhost:11434/api/chat');
});

test('configuracion: IA_PROVEEDOR desconocido da un error claro', () => {
  assert.throws(() => ejecutarNodo('configuracion.js', {}, {}, { env: { IA_PROVEEDOR: 'gpt' } }), /IA_PROVEEDOR debe ser "anthropic" u "ollama"/);
});

test('Ollama: respuesta correcta -> resumen disponible, marcado como local', () => {
  const r = validarIa(prepararIa(parteFijo(0, 30, -3), {}, ENV_OLLAMA), respuestaOllama(TRANQUILO));
  assert.strictEqual(r.ia.disponible, true, r.ia.motivo);
  assert.strictEqual(r.ia.modelo, 'qwen2.5:3b');
  assert.strictEqual(r.ia.proveedor, 'ollama');
  assert.ok(ejecutarNodo('generar_respuesta.js', r).html.includes('Redactado por qwen2.5:3b (modelo local, Ollama)'));
});

test('Ollama: las mismas validaciones que con Claude', () => {
  const prep = prepararIa(parteFijo(0, 30, -3), {}, ENV_OLLAMA);
  const motivo = resp => validarIa(prep, resp).ia.motivo;
  assert.strictEqual(motivo(respuestaOllama('no es json')), 'la respuesta no es un JSON válido');
  assert.match(motivo(respuestaOllama({ ...TRANQUILO, resumen: 'Rachas de 45 km/h.' })), /cifras que no están en los datos \(45\)/);
  assert.strictEqual(motivo(respuestaOllama({ ...TRANQUILO, nivel: 'peligro' })), 'el texto avisa de un peligro, pero no hay alertas');
  assert.strictEqual(motivo(respuestaOllama(TRANQUILO, { done_reason: 'length' })), 'la respuesta llegó cortada (límite de longitud)');
  assert.strictEqual(motivo({ model: 'x' }), 'respuesta inesperada de Ollama');
});

test('Ollama: errores de conexion, modelo no descargado y tiempo agotado', () => {
  const prep = prepararIa(parteFijo(0, 30, -3), {}, ENV_OLLAMA);
  const motivo = resp => validarIa(prep, resp).ia.motivo;
  assert.strictEqual(motivo({ error: { message: 'connect ECONNREFUSED 172.18.0.3:11434' } }), 'no se pudo conectar con Ollama (¿está arrancado el perfil ia-local?)');
  assert.strictEqual(motivo({ error: { message: 'getaddrinfo ENOTFOUND ollama' } }), 'no se pudo conectar con Ollama (¿está arrancado el perfil ia-local?)');
  assert.strictEqual(motivo({ error: { message: 'x', cause: { message: '404 - "{\\"error\\":\\"model not found\\"}"' } } }), 'el modelo no está descargado en Ollama (HTTP 404)');
  assert.strictEqual(motivo({ error: { message: 'timeout of 180000ms exceeded' } }), 'Ollama tardó demasiado en responder');
});

test('Ollama: el texto guardado de un proveedor no se reutiliza con el otro', () => {
  const memoria = {};
  validarIa(prepararIa(parteFijo(0, 30, -3), memoria, ENV_OLLAMA), respuestaOllama(TRANQUILO), memoria);
  assert.strictEqual(prepararIa(parteFijo(0, 30, -3), memoria, ENV_OLLAMA).llamar, false);
  assert.strictEqual(prepararIa(parteFijo(0, 30, -3), memoria, ENV_IA).llamar, true);
});

test('Ollama: nodo HTTP sin credencial y perfil opcional en docker-compose', () => {
  const wf = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'workflow_parte_nieve.json'), 'utf8'));
  const n = wf.nodes.find(x => x.name === 'Ollama local');
  assert.strictEqual(n.parameters.url, "={{ $('Preparar IA').first().json.url }}");
  assert.ok(!n.credentials);
  assert.strictEqual(n.onError, 'continueRegularOutput');
  const compose = fs.readFileSync(path.join(__dirname, '..', 'docker-compose.yml'), 'utf8');
  assert.strictEqual((compose.match(/profiles: \["ia-local"\]/g) || []).length, 2); // ollama y ollama-modelo
  assert.ok(!/image: ollama\/ollama:latest/.test(compose), 'version de Ollama fijada');
});

test('IA: el texto guardado depende tambien de las instrucciones y del esquema', () => {
  const prep = prepararIa(parteFijo(0, 30, -3));
  const clave = JSON.parse(prep.clave);
  assert.strictEqual(clave.sistema, prep.peticion.system);
  assert.deepStrictEqual(clave.esquema, prep.peticion.output_config.format.schema);
  // Un texto guardado con otras instrucciones no se reutiliza
  const memoria = { ia: { clave: JSON.stringify({ ...clave, sistema: 'instrucciones antiguas' }), resultado: { disponible: true } } };
  assert.strictEqual(prepararIa(parteFijo(0, 30, -3), memoria).llamar, true);
});

// ---------- la pagina no espera a la IA ----------
test('IA en preparacion: el parte sale ya, con el aviso, y la IA trabaja despues', () => {
  const prep = prepararIa(parteFijo(0, 30, -3));
  assert.strictEqual(prep.llamar, true);
  assert.strictEqual(prep.parte.ia.enPreparacion, true);
  const r = ejecutarNodo('generar_respuesta.js', prep, {}, { env: ENV_IA });
  assert.ok(r.html.includes('El resumen con IA se está redactando y estará en la próxima visita'));
  assert.strictEqual(r.parte.ia.enPreparacion, true);
  assert.strictEqual(r.parte.dias.length, 1);
  assert.ok(!('peticion' in r.parte), 'el JSON publico no lleva la peticion a la IA');
});

test('IA guardada: la siguiente visita la muestra sin llamar', () => {
  const memoria = {};
  validarIa(prepararIa(parteFijo(0, 30, -3), memoria), respuestaApi(TRANQUILO), memoria);
  const prep = prepararIa(parteFijo(0, 30, -3), memoria);
  assert.strictEqual(prep.llamar, false);
  const r = ejecutarNodo('generar_respuesta.js', prep, {}, { env: ENV_IA });
  assert.ok(r.html.includes(TRANQUILO.titular));
});

test('situacion redondeada: pequenos cambios no piden un resumen nuevo, los importantes si', () => {
  const memoria = {};
  const sinCifras = { ...TRANQUILO, titular: 'Días tranquilos', resumen: 'Sin nieve nueva y sin alertas.' };
  assert.strictEqual(validarIa(prepararIa(parteFijo(0, 41.5, -3.2), memoria), respuestaApi(sinCifras), memoria).ia.disponible, true);
  assert.strictEqual(prepararIa(parteFijo(0, 41.6, -3.3), memoria).llamar, false); // misma situacion
  assert.strictEqual(prepararIa(parteFijo(0, 41.6, -3.3), memoria).ia.guardado, true);
  assert.strictEqual(prepararIa(parteFijo(0, 48, -3.2), memoria).llamar, true);     // rachas: 40 -> 50
  assert.strictEqual(prepararIa(parteFijo(3, 41.5, -3.2), memoria).llamar, true);   // nieve: 0 -> 3 cm
  const datos = prepararIa(parteFijo(0.4, 41.5, -3.6)).datos.dias[0];
  assert.deepStrictEqual([datos.temperatura_min_c, datos.nieve_cm, datos.rachas_kmh], [-4, 0, 40]);
  assert.ok(!Object.is(prepararIa(parteFijo(0, 30, -0.2)).datos.dias[0].temperatura_min_c, -0), 'sin -0');
});

test('situacion redondeada: el modelo puede usar las cifras redondeadas que recibio', () => {
  const r = validarIa(prepararIa(parteFijo(0, 41.5, -3.6)), respuestaApi({ ...TRANQUILO, resumen: 'Rachas de unos 40 km/h y mínimas de -4 grados.' }));
  assert.strictEqual(r.ia.disponible, true, r.ia.motivo);
});

// ---------- el texto no puede hablar de alertas si no las hay ----------
test('IA: rechaza palabras de alerta en un dia sin alertas (caso real de Ollama)', () => {
  const motivo = salida => validarIa(prepararIa(parteFijo(0, 30, -3)), respuestaApi({ ...TRANQUILO, ...salida })).ia;
  // El titular real que dejo pasar la version anterior: nivel "tranquilo", pero el texto dice "Alerta"
  assert.strictEqual(motivo({ titular: 'Alerta de nieve: Formigal-Panticosa sin nieve' }).motivo, 'el texto habla de "alerta", pero no hay alertas');
  assert.strictEqual(motivo({ resumen: 'Posible cierre de remontes el domingo.' }).motivo, 'el texto habla de "cierre", pero no hay alertas');
  assert.strictEqual(motivo({ recomendaciones: ['Cuidado: la bajada es peligrosa.'] }).motivo, 'el texto habla de "peligrosa", pero no hay alertas');
  assert.strictEqual(motivo({ resumen: 'Los remontes podrían cerrarse... o no: CERRADOS.' }).motivo, 'el texto habla de "cerrados", pero no hay alertas');
});

test('IA: las negaciones si se aceptan ("sin alertas", "no hay riesgo de cierre")', () => {
  const ok = salida => validarIa(prepararIa(parteFijo(0, 30, -3)), respuestaApi({ ...TRANQUILO, ...salida })).ia;
  for (const frase of ['Domingo sin alertas', 'Ninguna alerta para el domingo', 'Sin ningún peligro a la vista',
    'No se esperan alertas', 'No hay riesgo de cierre de remontes', 'Ningún aviso ni alerta']) {
    const r = ok({ titular: frase });
    assert.strictEqual(r.disponible, true, `${frase}: ${r.motivo}`);
  }
  // Palabras que solo se parecen no cuentan
  assert.strictEqual(ok({ resumen: 'Día alertado... no: día despejado y tranquilo.' }).disponible, true);
});

test('IA: con alertas reales, hablar de alertas es correcto', () => {
  const r = validarIa(prepararIa(parteFijo(0, 85, -3)), respuestaApi({
    titular: 'Alerta por viento el domingo', resumen: 'Rachas de hasta 85 km/h: posible cierre de remontes.', nivel: 'peligro', recomendaciones: ['Consulta el estado de los remontes.'],
  }));
  assert.strictEqual(r.ia.disponible, true, r.ia.motivo);
});
