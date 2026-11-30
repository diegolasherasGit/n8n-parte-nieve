// Nodo "Generar estado" (Code, Run Once for All Items)
// Estado de cada parte del sistema, a partir de lo que cada nodo apunta en la memoria del flujo
// (anotarEstado, en src/comun.js). Lo consulta la vigilancia diaria (workflow_vigilancia.json).
const cfg = $('Configuracion estado').first().json;
const memoria = $getWorkflowStaticData('global');
const apuntado = memoria.estado || {};

const COMPONENTES = [
  { id: 'openMeteo', nombre: 'Previsión (Open-Meteo)', activo: true },
  { id: 'baseDatos', nombre: 'Histórico (PostgreSQL)', activo: true },
  { id: 'ia', nombre: `Resumen con IA (${cfg.ia.proveedor})`, activo: cfg.ia.activa },
  { id: 'aemet', nombre: `Mediciones de AEMET (estación ${cfg.aemet.estacion})`, activo: cfg.aemet.activa },
];
const componentes = COMPONENTES.map(c => {
  const x = apuntado[c.id] || {};
  const ok = x.ultimoOk || null, fallo = x.ultimoFallo || null;
  // "fallo" si lo último que pasó fue un fallo (las fechas ISO se comparan bien como texto)
  const estado = !c.activo ? 'desactivado'
    : !ok && !fallo ? 'sin datos todavía'
    : fallo && (!ok || fallo > ok) ? 'fallo' : 'ok';
  return { id: c.id, nombre: c.nombre, estado, ultimoOk: ok, ultimoFallo: fallo,
    detalle: estado === 'fallo' ? (x.motivo || null) : (x.detalle || null) };
});
const problemas = componentes.filter(c => c.estado === 'fallo').map(c => `${c.nombre}: ${c.detalle || 'sin detalle'}`);
return [{ json: { estacion: cfg.estacion, generado: new Date().toISOString(), ok: problemas.length === 0, problemas, componentes } }];
