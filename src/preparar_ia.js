// Nodo "Preparar IA" (Code, Run Once for All Items)
// Decide si hay que pedir a la IA que redacte el parte y, si hace falta, prepara la petición.
// La página NO espera a la IA: "Generar respuesta" y "Responder" van antes y usan lo que hay ya
// (el resumen guardado para esta situación, o el motivo de que no haya). La IA trabaja después.
//   llamar = true  -> tras responder, "Claude API" u "Ollama local" hace la petición, "Validar IA"
//                     la comprueba y la guarda: estará en la siguiente visita (y en el correo).
//   llamar = false -> no hay IA, no hay parte, o ya hay un texto guardado para esta misma situación.
// Mismas instrucciones y mismo esquema para los dos proveedores; solo cambia el formato de la petición.
// La clave de Anthropic nunca pasa por aquí: la tiene la credencial que crea n8n-init.
const cfg = $('Configuracion').first().json;
const parte = $input.first().json;
const memoria = $getWorkflowStaticData('global');

// El parte sale con el campo "ia" ya puesto (lo que se puede mostrar ahora mismo).
const salida = (ia, extra = {}) => [{ json: { parte: ia === undefined ? parte : { ...parte, ia }, llamar: false, ia, ...extra } }];

if (parte.error || !Array.isArray(parte.dias)) return salida(undefined, { ia: null });
if (!cfg.ia.activa) return salida({ disponible: false, motivo: 'no hay clave de la API de Anthropic (ANTHROPIC_API_KEY)' });
const proveedor = cfg.ia.proveedor;
if (parte.dias.length === 0) return salida({ disponible: false, motivo: 'no hay días de previsión que resumir' });

// Los datos que ve el modelo: la "situación", redondeada (grados y cm enteros, rachas de 5 en 5 km/h).
// Así, que Open-Meteo pase de 41,5 a 41,6 km/h no genera un resumen nuevo (ni coste ni espera).
// Las alertas se calculan con los valores exactos y van tal cual; las cifras exactas están en las tarjetas.
const entero = v => Math.round(v) || 0; // "|| 0" evita el -0
const de5 = v => Math.round(v / 5) * 5;
const DIAS_SEMANA = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const datos = {
  estacion: parte.estacion,
  umbrales: cfg.umbrales,
  hay_alertas: parte.hayAlertas,
  dias: parte.dias.map(d => ({
    fecha: d.fecha,
    dia_semana: DIAS_SEMANA[new Date(`${d.fecha}T12:00:00Z`).getUTCDay()],
    temperatura_min_c: entero(d.tmin),
    temperatura_max_c: entero(d.tmax),
    nieve_cm: entero(d.nieve_cm),
    rachas_kmh: de5(d.racha_kmh),
    alertas: d.alertas,
  })),
};
const SISTEMA = `Eres el redactor del parte de nieve de una estación de esquí. Recibes la previsión de los próximos días ya calculada, en JSON, con las alertas que ha detectado el sistema. Escribe en español, con tono claro y profesional, para el equipo de operaciones y para los esquiadores.

Reglas:
- Usa solo los datos recibidos. No escribas ninguna cifra (temperaturas, centímetros, km/h, horas, porcentajes) que no aparezca en el JSON.
- Habla solo de los días que vienen en el JSON (nombrándolos por su día de la semana), no de "la semana" ni de otros días.
- No menciones nada que no esté en los datos: ni sol, nubes, lluvia, visibilidad o estado de las pistas, ni si los remontes están abiertos.
- Las alertas las decide el sistema, no tú: si las hay, menciónalas todas; no añadas alertas nuevas.
- titular: una sola frase, de menos de 100 caracteres.
- resumen: 2 o 3 frases sobre los próximos días.
- recomendaciones: entre 1 y 3 consejos prácticos y concretos.
- nivel: "tranquilo" si no hay ninguna alerta; "precaucion" si hay alguna; "peligro" si hay viento que puede cerrar remontes o varias alertas el mismo día.`;

const ESQUEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['titular', 'resumen', 'nivel', 'recomendaciones'],
  properties: {
    titular: { type: 'string', description: 'Una frase de menos de 100 caracteres' },
    resumen: { type: 'string', description: '2 o 3 frases sobre los próximos días' },
    nivel: { type: 'string', enum: ['tranquilo', 'precaucion', 'peligro'] },
    recomendaciones: { type: 'array', items: { type: 'string' }, description: 'Entre 1 y 3 consejos' },
  },
};

// Si no cambian la situación, el modelo ni las instrucciones, se reutiliza el texto guardado.
const clave = JSON.stringify({ proveedor, modelo: cfg.ia.modelo, sistema: SISTEMA, esquema: ESQUEMA, datos });
if (memoria.ia && memoria.ia.clave === clave) {
  return salida({ ...memoria.ia.resultado, guardado: true });
}
// Hay que pedirlo: de momento el parte sale sin resumen, con este aviso.
const enPreparacion = { disponible: false, enPreparacion: true, motivo: 'se está redactando; estará en la próxima visita' };

const usuario = JSON.stringify(datos, null, 2);

// Ollama (modelo local): "format" con el esquema obliga a responder con ese JSON.
if (proveedor === 'ollama') {
  const peticion = {
    model: cfg.ia.modelo,
    stream: false,
    format: ESQUEMA,
    options: { temperature: 0.2 },
    messages: [{ role: 'system', content: SISTEMA }, { role: 'user', content: usuario }],
  };
  return [{ json: { parte: { ...parte, ia: enPreparacion }, llamar: true, ia: enPreparacion, proveedor, clave, datos, peticion, url: `${cfg.ia.urlOllama}/api/chat` } }];
}

// Anthropic (Claude): salida estructurada con output_config.format.
const peticion = {
  model: cfg.ia.modelo,
  max_tokens: 8000,
  // Tarea corta y con los datos ya calculados: esfuerzo bajo es suficiente y más rápido.
  output_config: { effort: 'low', format: { type: 'json_schema', schema: ESQUEMA } },
  // Si el modelo rechazara la petición, la API la repite con el modelo de respaldo recomendado.
  fallbacks: 'default',
  system: SISTEMA,
  messages: [{ role: 'user', content: usuario }],
};

return [{ json: { parte: { ...parte, ia: enPreparacion }, llamar: true, ia: enPreparacion, proveedor, clave, datos, peticion } }];
