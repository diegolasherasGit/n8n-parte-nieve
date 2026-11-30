// Nodo "Preparar AEMET" (Code, Run Once for All Items)
// Decide si toca pedir a AEMET las mediciones de la estación (últimos 31 días) y prepara la petición.
// Va después de guardar los datos del modelo, y después de responder: no hace esperar a nadie.
// Solo pide si hay clave (AEMET_CONFIGURADA) y:
//   - han pasado 6 h desde la última vez que AEMET respondió bien (publica los datos diarios una vez al día,
//     con unos 3 días de retraso: pedir en cada visita no sirve de nada), y
//   - han pasado 30 min desde el último intento (si AEMET falló, se reintenta pronto, pero sin insistir).
const cfg = $('Configuracion').first().json;
const parte = $('Generar parte').first().json;
const memoria = $getWorkflowStaticData('global');
// Le llega el resultado de "Guardar historico": se aprovecha para apuntar si la base de datos funciona.
const guardado = $input.first().json;
if (Array.isArray(parte.registro)) {
  anotarEstado(memoria, 'baseDatos', !guardado.error, guardado.error ? `no se pudo guardar el histórico: ${guardado.error.message || guardado.error}` : 'histórico guardado');
}
if (!cfg.aemet.activa || !Array.isArray(parte.registro)) return [];

const TRAS_EXITO_MS = 6 * 60 * 60 * 1000, TRAS_INTENTO_MS = 30 * 60 * 1000;
const hace = campo => Date.now() - Date.parse((memoria.aemet || {})[campo]); // NaN si nunca
if (hace('ultimoExito') < TRAS_EXITO_MS || hace('ultimoIntento') < TRAS_INTENTO_MS) return [];
memoria.aemet = { ...(memoria.aemet || {}), ultimoIntento: new Date().toISOString() };

const dia = ms => new Date(ms).toISOString().slice(0, 10);
const fin = dia(Date.now()), ini = dia(Date.now() - 31 * 24 * 60 * 60 * 1000);
const url = 'https://opendata.aemet.es/opendata/api/valores/climatologicos/diarios/datos/' +
  `fechaini/${ini}T00:00:00UTC/fechafin/${fin}T23:59:59UTC/estacion/${encodeURIComponent(cfg.aemet.estacion)}`;
return [{ json: { url } }];
