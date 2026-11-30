// Nodo "Aviso de fallo" (Code, Run Once for All Items) - flujo de vigilancia
// n8n lanza este flujo cuando una ejecución del parte falla de verdad (p. ej., no se puede enviar el
// correo de las 07:30). Prepara un correo con qué nodo falló y por qué.
const cfg = $('Configuracion fallo').first().json;
const f = $('Error en el parte').first().json;
if (!cfg.correo.destino) return [];

const ej = f.execution || {};
const error = ej.error || {};
const nodo = ej.lastNodeExecuted || (error.node && error.node.name) || 'desconocido';
const texto = [
  `Ha fallado una ejecución del flujo "${(f.workflow && f.workflow.name) || 'Parte de nieve'}".`,
  '',
  `Nodo: ${nodo}`,
  `Error: ${String(error.message || 'sin mensaje').replace(/\s*\[line \d+\]$/, '')}`,
  ej.id ? `Ejecución: ${ej.id}${ej.url ? ` (${ej.url})` : ''}` : '',
  ej.mode ? `Lanzada por: ${ej.mode}` : '',
  '',
  'El detalle está en el editor de n8n, en Executions.',
  'Si el fallo es del servidor de correo, este aviso tampoco podrá enviarse: revisa Executions.',
].join('\n').replace(/\n{3,}/g, '\n\n'); // sin huecos dobles si falta algún dato

return [{ json: { para: cfg.correo.destino, de: cfg.correo.remitente,
  asunto: `[Fallo] Parte de nieve ${cfg.estacion}: error en "${nodo}"`, texto } }];
