// Nodo "Generar respuesta" (Code, Run Once for All Items)
// Prepara las dos respuestas: el parte en JSON y la página web. "Responder" elige cuál enviar según el webhook.
// Si hay resumen de IA (ya validado por "Validar IA"), va arriba; las tarjetas son siempre los datos del sistema.
// Le llega la salida de "Preparar IA": el parte, con el campo "ia" de lo que se puede mostrar ya.
const entrada = $input.first().json;
// "registro" (todos los días, para el histórico) no forma parte del parte público.
const { registro, ...p } = entrada.parte || entrada;
const cfg = $('Configuracion').first().json;

// Respuesta del webhook "probar correo". Se responde antes de enviar el correo (y antes de la IA),
// así que se dice si se va a enviar y a quién, con las mismas condiciones que "Preparar correo".
const hayParte = !p.error && Array.isArray(p.dias);
const correoPrueba = !cfg.correo.permitirPrueba ? 'no enviado: el webhook de prueba está desactivado (PERMITIR_PRUEBA_CORREO)'
  : !hayParte ? 'no enviado: no hay datos del tiempo'
  : !cfg.correo.destino ? 'no enviado: falta CORREO_DESTINO'
  : `enviándose a ${cfg.correo.destino} (llega en unos segundos; más si se está redactando el resumen con IA)`;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ZONA = 'Europe/Madrid';
const fechaHora = iso => {
  const t = new Date(iso);
  return isNaN(t) ? String(iso) : t.toLocaleString('es-ES', { timeZone: ZONA, day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
};
// Las fechas del parte son días (AAAA-MM-DD): se leen a mediodía UTC para que la zona horaria no cambie el día.
const dia = f => {
  const t = new Date(`${f}T12:00:00Z`);
  return isNaN(t) ? String(f) : t.toLocaleDateString('es-ES', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'short' });
};

// Si "Generar parte" falló (onError: continuar), llega { error } en vez del parte: aviso y código 503.
if (p.error || !Array.isArray(p.dias)) {
  const detalle = String(p.error || 'respuesta inesperada').replace(/\s*\[line \d+\]$/, '');
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Parte de nieve - sin datos</title>
<style>body{font-family:system-ui,sans-serif;background:#eef3f8;margin:0;padding:24px;color:#1b2a3a}
.aviso{background:#fff;border-radius:12px;padding:20px;border-top:6px solid #e67e22;max-width:640px}</style></head><body>
<div class="aviso"><h1>Parte de nieve no disponible</h1>
<p>No se ha podido obtener la previsión y todavía no hay datos guardados. Vuelve a intentarlo en unos minutos.</p>
<p class="sub">Detalle: ${esc(detalle)}</p></div>
</body></html>`;
  return [{ json: { html, parte: { error: detalle }, sinDatos: true, correoPrueba } }];
}

const NIVELES = { tranquilo: 'Tranquilo', precaucion: 'Precaución', peligro: 'Peligro' };
const ia = p.ia;
const bloqueIa = !ia ? '' : ia.disponible ? `
<div class="ia ${esc(ia.nivel)}">
  <div class="ia-cab">Resumen redactado con IA &middot; <b>${esc(NIVELES[ia.nivel] || ia.nivel)}</b></div>
  <h2>${esc(ia.titular)}</h2>
  <p>${esc(ia.resumen)}</p>
  <ul>${ia.recomendaciones.map(r => `<li>${esc(r)}</li>`).join('')}</ul>
  <p class="ia-nota">Redactado por ${esc(ia.modelo || 'la IA')}${ia.proveedor === 'ollama' ? ' (modelo local, Ollama)' : ''} a partir de los datos de abajo y comprobado antes de publicarlo. Las cifras y las alertas son las de las tarjetas.</p>
</div>` : ia.enPreparacion
  ? `<p class="ia-no">El resumen con IA se está redactando y estará en la próxima visita. Los datos de abajo están completos.</p>`
  : `<p class="ia-no">Resumen con IA no disponible: ${esc(ia.motivo)}. Los datos de abajo están completos.</p>`;
const tarjetas = p.dias.map(x => `
  <div class="card ${x.alertas.length ? 'alerta' : 'ok'}">
    <h2>${esc(dia(x.fecha))}</h2>
    <p class="temp">${esc(x.tmin)}&deg; / ${esc(x.tmax)}&deg;C</p>
    <p>Nieve: <b>${esc(x.nieve_cm)} cm</b></p>
    <p>Rachas: <b>${esc(x.racha_kmh)} km/h</b></p>
    ${x.alertas.length ? '<ul>' + x.alertas.map(a => '<li>' + esc(a) + '</li>').join('') + '</ul>' : '<p class="sin">Sin alertas</p>'}
  </div>`).join('');
const html = `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Parte de nieve - ${esc(p.estacion)}</title>
<style>
body{font-family:system-ui,sans-serif;background:#eef3f8;margin:0;padding:24px;color:#1b2a3a}
h1{margin:0 0 4px} .sub{color:#5b6b7c;margin:0 0 20px}
.estado{display:inline-block;padding:6px 14px;border-radius:20px;font-weight:600;margin-bottom:20px;color:#fff;background:${p.hayAlertas ? '#c0392b' : '#27ae60'}}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px}
.card{background:#fff;border-radius:12px;padding:16px;box-shadow:0 2px 8px rgba(0,0,0,.08);border-top:6px solid #27ae60}
.card.alerta{border-top-color:#c0392b}
.card h2{margin:0 0 8px;font-size:1rem;color:#5b6b7c;text-transform:capitalize}
.temp{font-size:1.6rem;font-weight:700;margin:4px 0 10px}
.card p{margin:4px 0} .card ul{margin:8px 0 0;padding-left:18px;color:#c0392b;font-weight:600}
.sin{color:#27ae60}
.caducado{background:#fdebd0;border-left:6px solid #e67e22;padding:10px 14px;border-radius:8px;margin-bottom:20px}
.ia{background:#fff;border-radius:12px;padding:16px 18px;margin-bottom:20px;box-shadow:0 2px 8px rgba(0,0,0,.08);border-left:6px solid #27ae60}
.ia.precaucion{border-left-color:#e67e22} .ia.peligro{border-left-color:#c0392b}
.ia h2{margin:4px 0 8px;font-size:1.25rem} .ia p{margin:6px 0} .ia ul{margin:8px 0;padding-left:20px}
.ia-cab{color:#5b6b7c;font-size:.9rem} .ia-nota{color:#5b6b7c;font-size:.85rem}
.ia-no{color:#5b6b7c;font-size:.9rem;margin:0 0 16px}
</style></head><body>
<h1>Parte de nieve - ${esc(p.estacion)}</h1>
<p class="sub">Datos: Open-Meteo &middot; ${esc(p.origen)} &middot; actualizado el ${esc(fechaHora(p.actualizado))}</p>
<div class="estado">${p.hayAlertas ? 'HAY ALERTAS' : 'SIN ALERTAS'}</div>
${bloqueIa}
${p.caducado ? '<div class="caducado"><b>Atención:</b> estos datos tienen más de 24 horas y pueden no estar actualizados.</div>' : ''}
<div class="grid">${tarjetas || '<p>No hay previsión vigente para hoy ni los próximos días.</p>'}</div>
</body></html>`;
return [{ json: { html, parte: p, sinDatos: false, correoPrueba } }];
