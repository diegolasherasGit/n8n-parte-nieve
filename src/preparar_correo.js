// Nodo "Preparar correo" (Code, Run Once for All Items)
// Prepara el aviso por correo. Solo sigue adelante (devuelve un item) si:
//   - lo ha lanzado la ejecución diaria y hay alertas, o
//   - lo ha lanzado el webhook "probar correo" y está permitido (PERMITIR_PRUEBA_CORREO=true;
//     envía aunque no haya alertas, marcado como [Prueba]),
//   - y además hay parte (no es la respuesta de "sin datos") y destinatario (CORREO_DESTINO).
// Las visitas a la web y al JSON nunca envían correos.
// Si no, devuelve [] y "Enviar correo" no se ejecuta.
const cfg = $('Configuracion').first().json;
// Le llega la salida de "Validar IA": el parte con el resumen de IA ya resuelto (o { error }).
const p = $input.first().json;
const sinDatos = !!p.error || !Array.isArray(p.dias);

const programado = $('Cada dia 07:30').isExecuted;
const prueba = $('Webhook probar correo').isExecuted && cfg.correo.permitirPrueba;
if (!(programado || prueba) || sinDatos || !p || !cfg.correo.destino) return [];
if (!prueba && !p.hayAlertas) return [];

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Igual que en la página web: "sábado, 28 nov" (se lee a mediodía UTC para no cambiar de día).
const dia = f => {
  const t = new Date(`${f}T12:00:00Z`);
  if (isNaN(t)) return String(f);
  const s = t.toLocaleDateString('es-ES', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'short' });
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const conAlertas = p.dias.filter(x => x.alertas.length);
const prevision = x => `${dia(x.fecha)}: ${x.tmin} / ${x.tmax} °C, nieve ${x.nieve_cm} cm, rachas ${x.racha_kmh} km/h${x.alertas.length ? ' (ALERTA)' : ''}`;
const n = conAlertas.reduce((t, x) => t + x.alertas.length, 0);
const asunto = `${prueba ? '[Prueba] ' : ''}Parte de nieve ${p.estacion}: ${n === 0 ? 'sin alertas' : `${n} ${n === 1 ? 'alerta' : 'alertas'}`}`;

const avisos = [];
if (prueba) avisos.push('Correo de prueba enviado a petición (webhook "probar correo").');
if (p.origen !== 'en directo') avisos.push(`Datos de respaldo: ${p.origen}.`);
if (p.caducado) avisos.push('Atención: estos datos tienen más de 24 horas y pueden no estar actualizados.');

// Resumen de IA (si lo hay): va primero; las alertas y la tabla siguen siendo los datos del sistema.
const ia = p.ia && p.ia.disponible ? p.ia : null;
const texto = [
  `Parte de nieve - ${p.estacion}`,
  ...avisos,
  '',
  ...(ia ? [`Resumen (redactado con IA): ${ia.titular}`, ia.resumen, ...ia.recomendaciones.map(r => `  * ${r}`), ''] : []),
  ...(conAlertas.length ? conAlertas.map(x => `${dia(x.fecha)}:\n${x.alertas.map(a => `  - ${a}`).join('\n')}`) : ['Sin alertas en los próximos días.']),
  '',
  'Previsión completa:',
  ...p.dias.map(prevision),
].join('\n');

const html = `<div style="font-family:system-ui,sans-serif;color:#1b2a3a">
<h2 style="margin:0 0 8px">Parte de nieve - ${esc(p.estacion)}</h2>
${avisos.map(a => `<p style="background:#fdebd0;border-left:4px solid #e67e22;padding:6px 10px">${esc(a)}</p>`).join('\n')}
${ia ? `<div style="border-left:4px solid #5b6b7c;padding:4px 12px;margin:12px 0"><div style="color:#5b6b7c;font-size:13px">Resumen redactado con IA</div><p style="font-weight:600;margin:4px 0">${esc(ia.titular)}</p><p style="margin:4px 0">${esc(ia.resumen)}</p><ul style="margin:4px 0">${ia.recomendaciones.map(r => `<li>${esc(r)}</li>`).join('')}</ul></div>` : ''}
${conAlertas.length ? '' : '<p style="color:#27ae60;font-weight:600">Sin alertas en los próximos días.</p>'}
${conAlertas.map(x => `<h3 style="margin:16px 0 4px">${esc(dia(x.fecha))}</h3>
<ul style="margin:0;color:#c0392b;font-weight:600">${x.alertas.map(a => `<li>${esc(a)}</li>`).join('')}</ul>`).join('\n')}
<h3 style="margin:16px 0 4px">Previsión completa</h3>
<table style="border-collapse:collapse">
<tr style="text-align:left;color:#5b6b7c"><th style="padding:4px 12px 4px 0">Día</th><th style="padding:4px 12px 4px 0">Mín / máx</th><th style="padding:4px 12px 4px 0">Nieve</th><th style="padding:4px 12px 4px 0">Rachas</th></tr>
${p.dias.map(x => `<tr style="${x.alertas.length ? 'color:#c0392b;font-weight:600' : ''}"><td style="padding:4px 12px 4px 0">${esc(dia(x.fecha))}</td><td style="padding:4px 12px 4px 0">${esc(x.tmin)} / ${esc(x.tmax)} °C</td><td style="padding:4px 12px 4px 0">${esc(x.nieve_cm)} cm</td><td style="padding:4px 12px 4px 0">${esc(x.racha_kmh)} km/h</td></tr>`).join('\n')}
</table>
</div>`;

return [{ json: { para: cfg.correo.destino, de: cfg.correo.remitente, asunto, texto, html } }];
