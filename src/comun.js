// ---- Funciones comunes (src/comun.js) ----
// build_workflow.js añade este bloque al principio de cada nodo Code, y los tests hacen lo mismo:
// así lo que comparten varios nodos (reglas de alerta, fechas, escapar HTML) existe una sola vez.

// Reglas de alerta: las usan el parte (datos del modelo) y los días medidos por AEMET.
function alertasDelDia(u, { nieve_cm, racha_kmh, tmin }) {
  const alertas = [];
  if (nieve_cm >= u.nieve_cm) alertas.push(`NEVADA FUERTE (>= ${u.nieve_cm} cm)`);
  if (racha_kmh >= u.racha_kmh) alertas.push(`VIENTO FUERTE: posible cierre de remontes (rachas >= ${u.racha_kmh} km/h)`);
  if (tmin <= u.frio_c) alertas.push(`FRÍO INTENSO (<= ${u.frio_c} °C)`);
  return alertas;
}

// Texto seguro dentro de HTML
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Hoy en Madrid, como AAAA-MM-DD (las fechas de Open-Meteo y AEMET van en ese formato)
const hoyMadrid = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });

// Las fechas son días (AAAA-MM-DD): se leen a mediodía UTC para que la zona horaria no cambie el día.
const fechaDia = f => new Date(`${f}T12:00:00Z`);
const DIAS_SEMANA = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const DIAS_CORTOS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
// "sábado, 28 nov" (o "Sábado, 28 nov")
const diaLegible = (f, mayuscula = false) => {
  const t = fechaDia(f);
  if (isNaN(t)) return String(f);
  const s = t.toLocaleDateString('es-ES', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'short' });
  return mayuscula ? s.charAt(0).toUpperCase() + s.slice(1) : s;
};
const diaCorto = f => DIAS_CORTOS[fechaDia(f).getUTCDay()];                         // "sáb"
const fechaCorta = f => `${Number(f.slice(8, 10))} ${MESES_CORTOS[Number(f.slice(5, 7)) - 1]}`; // "28 nov"
// Estado de cada parte del sistema (para /webhook/parte-nieve-estado y la vigilancia diaria):
// se apunta en la memoria del flujo si la última vez fue bien o mal, y por qué.
function anotarEstado(memoria, componente, ok, detalle = '') {
  const estado = memoria.estado || (memoria.estado = {});
  const anterior = estado[componente] || {};
  const ahora = new Date().toISOString();
  estado[componente] = ok
    ? { ...anterior, ultimoOk: ahora, detalle }
    : { ...anterior, ultimoFallo: ahora, motivo: detalle };
}
// ---- Fin de las funciones comunes ----
