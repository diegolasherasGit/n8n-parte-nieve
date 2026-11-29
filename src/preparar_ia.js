// Nodo "Preparar IA" (Code, Run Once for All Items)
// Decide si hay que pedir a Claude que redacte el parte y, si hace falta, prepara la petición.
//   llamar = true  -> el nodo "Claude API" hace la petición y "Validar IA" comprueba la respuesta.
//   llamar = false -> no hay clave, no hay parte, o ya hay un texto guardado para estos mismos datos.
// La clave nunca pasa por aquí: la credencial "Anthropic parte de nieve" la crea n8n-init y solo la
// usa el nodo HTTP. Este nodo solo sabe si hay clave (IA_ACTIVA).
const cfg = $('Configuracion').first().json;
const parte = $input.first().json;
const memoria = $getWorkflowStaticData('global');

const salida = (extra) => [{ json: { parte, llamar: false, ...extra } }];

if (parte.error || !Array.isArray(parte.dias)) return salida({ ia: null });
if (!cfg.ia.activa) return salida({ ia: { disponible: false, motivo: 'no hay clave de la API de Anthropic (ANTHROPIC_API_KEY)' } });
if (parte.dias.length === 0) return salida({ ia: { disponible: false, motivo: 'no hay días de previsión que resumir' } });

// Los datos que ve el modelo. Si no cambian, se reutiliza el texto guardado (sin coste ni espera).
const DIAS_SEMANA = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const datos = {
  estacion: parte.estacion,
  umbrales: cfg.umbrales,
  hay_alertas: parte.hayAlertas,
  dias: parte.dias.map(d => ({
    fecha: d.fecha,
    dia_semana: DIAS_SEMANA[new Date(`${d.fecha}T12:00:00Z`).getUTCDay()],
    temperatura_min_c: d.tmin,
    temperatura_max_c: d.tmax,
    nieve_cm: d.nieve_cm,
    rachas_kmh: d.racha_kmh,
    alertas: d.alertas,
  })),
};
const clave = JSON.stringify({ modelo: cfg.ia.modelo, datos });
if (memoria.ia && memoria.ia.clave === clave) {
  return salida({ ia: { ...memoria.ia.resultado, guardado: true } });
}

const SISTEMA = `Eres el redactor del parte de nieve de una estación de esquí. Recibes la previsión de los próximos días ya calculada, en JSON, con las alertas que ha detectado el sistema. Escribe en español, con tono claro y profesional, para el equipo de operaciones y para los esquiadores.

Reglas:
- Usa solo los datos recibidos. No escribas ninguna cifra (temperaturas, centímetros, km/h, horas, porcentajes) que no aparezca en el JSON.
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

const peticion = {
  model: cfg.ia.modelo,
  max_tokens: 8000,
  // Tarea corta y con los datos ya calculados: esfuerzo bajo es suficiente y más rápido.
  output_config: { effort: 'low', format: { type: 'json_schema', schema: ESQUEMA } },
  // Si el modelo rechazara la petición, la API la repite con el modelo de respaldo recomendado.
  fallbacks: 'default',
  system: SISTEMA,
  messages: [{ role: 'user', content: JSON.stringify(datos, null, 2) }],
};

return [{ json: { parte, llamar: true, clave, datos, peticion } }];
