// Nodo "Aviso de problemas" (Code, Run Once for All Items) - flujo de vigilancia
// Cada día, después del parte de las 07:30, consulta /webhook/parte-nieve-estado. Si alguna parte está
// fallando (AEMET rechaza la clave, la IA falla, Open-Meteo no responde, la base de datos...), avisa por
// correo. Si todo va bien, no envía nada.
const cfg = $('Configuracion estado diario').first().json;
const r = $input.first().json;
if (!cfg.correo.destino) return [];

let problemas, componentes = [];
if (r.error || !Array.isArray(r.componentes)) {
  problemas = ['No se ha podido consultar el estado del parte: el flujo principal no responde (¿está publicado?).'];
} else {
  if (r.ok) return [];
  problemas = r.problemas;
  componentes = r.componentes;
}
const texto = [
  `Problemas en el parte de nieve ${cfg.estacion}:`,
  ...problemas.map(p => `  - ${p}`),
  ...(componentes.length ? ['', 'Estado de cada parte:', ...componentes.map(c => `  ${c.estado === 'ok' ? '✓' : c.estado === 'fallo' ? '✗' : '·'} ${c.nombre}: ${c.estado}`)] : []),
  '',
  'Detalle en /webhook/parte-nieve-estado y en el editor de n8n (Executions).',
].join('\n');
return [{ json: { para: cfg.correo.destino, de: cfg.correo.remitente,
  asunto: `[Aviso] Parte de nieve ${cfg.estacion}: ${problemas.length} ${problemas.length === 1 ? 'problema' : 'problemas'}`, texto } }];
