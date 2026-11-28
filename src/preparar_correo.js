// Nodo "Preparar correo" (Code, Run Once for All Items)
// Prepara el aviso por correo. Solo sigue adelante (devuelve un item) si:
//   - lo ha lanzado la ejecución diaria (las visitas a los webhooks no envían correos),
//   - hay parte (no es la respuesta de "sin datos"),
//   - hay alertas,
//   - y hay destinatario configurado (CORREO_DESTINO).
// Si no, devuelve [] y "Enviar correo" no se ejecuta.
const cfg = $('Configuracion').first().json;
const { parte: p, sinDatos } = $input.first().json;

const programado = $('Cada dia 07:30').isExecuted;
if (!programado || sinDatos || !p || !p.hayAlertas || !cfg.correo.destino) return [];

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Igual que en la página web: "sábado, 28 nov" (se lee a mediodía UTC para no cambiar de día).
const dia = f => {
  const t = new Date(`${f}T12:00:00Z`);
  if (isNaN(t)) return String(f);
  const s = t.toLocaleDateString('es-ES', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'short' });
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const conAlertas = p.dias.filter(x => x.alertas.length);
const n = conAlertas.reduce((t, x) => t + x.alertas.length, 0);
const asunto = `Parte de nieve ${p.estacion}: ${n} ${n === 1 ? 'alerta' : 'alertas'}`;

const avisos = [];
if (p.origen !== 'en directo') avisos.push(`Datos de respaldo: ${p.origen}.`);
if (p.caducado) avisos.push('Atención: estos datos tienen más de 24 horas y pueden no estar actualizados.');

const texto = [
  `Parte de nieve - ${p.estacion}`,
  ...avisos,
  '',
  ...conAlertas.map(x => `${dia(x.fecha)}:\n${x.alertas.map(a => `  - ${a}`).join('\n')}`),
  '',
  'Previsión completa:',
  p.resumen,
].join('\n');

const html = `<div style="font-family:system-ui,sans-serif;color:#1b2a3a">
<h2 style="margin:0 0 8px">Parte de nieve - ${esc(p.estacion)}</h2>
${avisos.map(a => `<p style="background:#fdebd0;border-left:4px solid #e67e22;padding:6px 10px">${esc(a)}</p>`).join('\n')}
${conAlertas.map(x => `<h3 style="margin:16px 0 4px">${esc(dia(x.fecha))}</h3>
<ul style="margin:0;color:#c0392b;font-weight:600">${x.alertas.map(a => `<li>${esc(a)}</li>`).join('')}</ul>`).join('\n')}
<h3 style="margin:16px 0 4px">Previsión completa</h3>
<pre style="font-family:inherit;margin:0">${esc(p.resumen)}</pre>
</div>`;

return [{ json: { para: cfg.correo.destino, de: cfg.correo.remitente, asunto, texto, html } }];
