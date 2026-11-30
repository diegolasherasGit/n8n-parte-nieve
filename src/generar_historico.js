// Nodo "Generar historico" (Code, Run Once for All Items)
// Página y JSON del histórico (últimos 30 días + previsión) a partir de lo leído en PostgreSQL.
// El gráfico se dibuja aquí, en SVG, sin librerías: tres gráficos pequeños con el mismo eje de fechas
// (nieve, rachas, temperaturas), cada uno con su escala, su umbral de alerta y la previsión sombreada.
const cfg = $('Configuracion historico').first().json;
const entrada = $input.first().json;
const u = cfg.umbrales;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const num = (v, dec = 1) => Number(v).toLocaleString('es-ES', { maximumFractionDigits: dec });
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const fechaCorta = f => `${Number(f.slice(8, 10))} ${MESES[Number(f.slice(5, 7)) - 1]}`;
const diaSemana = f => DIAS[new Date(`${f}T12:00:00Z`).getUTCDay()];
const NOTA = 'Días pasados: estimación del modelo de Open-Meteo, no mediciones. En montaña, la nieve y el viento del modelo pueden diferir mucho de la realidad. Días sombreados: previsión.';
// Cómo se presenta cada tipo de día (tabla y recuadro del gráfico)
const TIPOS = { estimado: 'estimado (modelo)', medido: 'medido (estación)', previsto: 'previsión' };

// Base de datos caída o sin acceso: aviso y 503.
if (entrada.error || !Array.isArray(entrada.dias)) {
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Histórico - no disponible</title>
<style>body{font-family:system-ui,sans-serif;background:#eef3f8;margin:0;padding:24px;color:#1b2a3a}
.aviso{background:#fff;border-radius:12px;padding:20px;border-top:6px solid #e67e22;max-width:640px}</style></head><body>
<div class="aviso"><h1>Histórico no disponible</h1><p>No se ha podido leer la base de datos. El parte del día sigue disponible en <a href="parte-nieve-web">parte-nieve-web</a>.</p></div>
</body></html>`;
  return [{ json: { html, historico: { error: 'no se ha podido leer la base de datos del histórico' }, sinDatos: true } }];
}

const dias = entrada.dias.map(d => ({ ...d, fuentes: d.fuentes || {}, precip_mm: d.precip_mm ?? null }));
const hayMedidos = dias.some(d => d.tipo === 'medido');
const nota = hayMedidos
  ? `Días medidos: temperatura, precipitación y racha (cuando la hay) de la estación de AEMET ${cfg.aemet.estacion} (Fuente: AEMET). ` +
    'La nieve es siempre estimación del modelo: la estación no la mide. Días estimados: modelo de Open-Meteo, no mediciones. Días sombreados: previsión.'
  : NOTA;
const deEstacion = (d, campo) => d.fuentes[campo] === 'estacion';
// El resumen es de los días pasados (no de la previsión).
const pasados = dias.filter(d => d.tipo !== 'previsto');
const conPrecip = pasados.filter(d => d.precip_mm !== null);
const resumen = pasados.length ? {
  dias: pasados.length,
  estimados: pasados.filter(d => d.tipo === 'estimado').length,
  medidos: pasados.filter(d => d.tipo === 'medido').length,
  precip_total_mm: conPrecip.length ? Math.round(conPrecip.reduce((t, d) => t + d.precip_mm, 0) * 10) / 10 : null,
  nieve_total_cm: Math.round(pasados.reduce((t, d) => t + d.nieve_cm, 0) * 10) / 10,
  racha_max_kmh: Math.max(...pasados.map(d => d.racha_kmh)),
  temperatura_min_c: Math.min(...pasados.map(d => d.tmin)),
  dias_con_alerta: pasados.filter(d => d.alertas.length).length,
} : null;
const historico = { estacion: cfg.estacion, nota, fuente_mediciones: hayMedidos ? `AEMET, estación ${cfg.aemet.estacion}` : null, umbrales: u, resumen, dias };

// ---------- gráfico (SVG) ----------
const W = 960, IZQ = 52, DER = 100, ANCHO = W - IZQ - DER;
const ALTO_PANEL = 120, SEP = 58, ARRIBA = 34;
const n = dias.length;
const hueco = n ? ANCHO / n : ANCHO;
const xc = i => IZQ + hueco * (i + 0.5);

// Escala "redonda" que incluye los datos y el umbral (para ver lo lejos o cerca que se ha quedado).
function escala(valores, minimo, extra) {
  let lo = Math.min(minimo, ...valores, extra), hi = Math.max(...valores, extra);
  if (hi === lo) hi = lo + 1;
  const bruto = (hi - lo) / 4;
  const mag = 10 ** Math.floor(Math.log10(bruto));
  const paso = [1, 2, 2.5, 5, 10].map(m => m * mag).find(p => p >= bruto);
  lo = Math.floor(lo / paso) * paso; hi = Math.ceil(hi / paso) * paso;
  const ticks = [];
  for (let t = lo; t <= hi + paso / 2; t += paso) ticks.push(Math.round(t * 100) / 100);
  return { lo, hi, ticks };
}

function panel(k, titulo, unidad, e, cuerpo, umbral, umbralTexto, leyenda) {
  const y0 = ARRIBA + k * (ALTO_PANEL + SEP);
  const y = v => y0 + ALTO_PANEL - ((v - e.lo) / (e.hi - e.lo)) * ALTO_PANEL;
  const ticks = e.ticks.map(t => `<line class="rejilla" x1="${IZQ}" x2="${W - DER}" y1="${y(t)}" y2="${y(t)}"/>
<text class="eje" x="${IZQ - 8}" y="${y(t) + 4}" text-anchor="end">${num(t)}</text>`).join('');
  const lineaUmbral = umbral === undefined ? '' : `<line class="umbral" x1="${IZQ}" x2="${W - DER}" y1="${y(umbral)}" y2="${y(umbral)}"/>
<text class="umbral-texto" x="${W - DER + 6}" y="${y(umbral) + 4}">${esc(umbralTexto)}</text>`;
  return `<g aria-hidden="true">
<text class="titulo-panel" x="${IZQ}" y="${y0 - 12}">${esc(titulo)} <tspan class="unidad">(${esc(unidad)})</tspan></text>
${leyenda ? leyenda(y0 - 16) : ''}
${ticks}${lineaUmbral}${cuerpo(y, y0)}</g>`;
}

const camino = (valores, y) => valores.map((v, i) => `${i ? 'L' : 'M'}${xc(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
const finLinea = (valores, y, clase, texto) => {
  const i = valores.length - 1;
  return `<circle class="${clase} punto" cx="${xc(i)}" cy="${y(valores[i])}" r="4"/>
<text class="etiqueta" x="${xc(i) + 10}" y="${y(valores[i]) + 4}">${esc(texto)}</text>`;
};

let svg = '';
if (n) {
  const previstos = dias.map((d, i) => d.tipo === 'previsto' ? i : -1).filter(i => i >= 0);
  const altoTotal = ARRIBA + 3 * (ALTO_PANEL + SEP) + 24;
  const banda = previstos.length ? `<rect class="prevision" x="${IZQ + hueco * previstos[0]}" y="${ARRIBA - 26}" width="${hueco * previstos.length}" height="${altoTotal - ARRIBA - 6}"/>
<text class="eje" x="${IZQ + hueco * (previstos[0] + previstos.length / 2)}" y="${ARRIBA - 14}" text-anchor="middle">Previsión</text>` : '';

  const nieve = dias.map(d => d.nieve_cm), racha = dias.map(d => d.racha_kmh);
  const tmin = dias.map(d => d.tmin), tmax = dias.map(d => d.tmax);
  const anchoBarra = Math.max(2, Math.min(24, hueco - 2));
  const pNieve = panel(0, 'Nieve caída', 'cm por día', escala(nieve, 0, u.nieve_cm), (y) => nieve.map((v, i) => {
    if (v <= 0) return '';
    const x = xc(i) - anchoBarra / 2, top = y(v), base = y(0), h = Math.max(1, base - top), r = Math.min(4, h, anchoBarra / 2);
    // Barra con el extremo de datos redondeado (4px) y la base recta
    return `<path class="serie-1" d="M${x},${base}V${top + r}Q${x},${top} ${x + r},${top}H${x + anchoBarra - r}Q${x + anchoBarra},${top} ${x + anchoBarra},${top + r}V${base}Z"/>`;
  }).join('') + `<line class="base" x1="${IZQ}" x2="${W - DER}" y1="${y(0)}" y2="${y(0)}"/>`, u.nieve_cm, `umbral ${num(u.nieve_cm)} cm`);
  const pRacha = panel(1, 'Racha máxima', 'km/h', escala(racha, 0, u.racha_kmh), (y) =>
    `<path class="linea serie-1-linea" d="${camino(racha, y)}"/>${finLinea(racha, y, 'serie-1', `${num(racha[n - 1])} km/h`)}`,
    u.racha_kmh, `umbral ${num(u.racha_kmh)}`);
  // Leyenda (dos series): una línea corta del color de cada serie + el nombre en color de texto
  const leyendaTemp = (yl) => {
    const x = W - DER - 190;
    return `<line class="linea serie-2-linea" x1="${x}" x2="${x + 16}" y1="${yl}" y2="${yl}"/><text class="leyenda" x="${x + 22}" y="${yl + 4}">máxima</text>
<line class="linea serie-1-linea" x1="${x + 90}" x2="${x + 106}" y1="${yl}" y2="${yl}"/><text class="leyenda" x="${x + 112}" y="${yl + 4}">mínima</text>`;
  };
  const pTemp = panel(2, 'Temperatura', '°C', escala([...tmin, ...tmax], Math.min(...tmin), u.frio_c), (y) =>
    `<path class="linea serie-2-linea" d="${camino(tmax, y)}"/><path class="linea serie-1-linea" d="${camino(tmin, y)}"/>` +
    finLinea(tmax, y, 'serie-2', `máx ${num(tmax[n - 1])}°`) + finLinea(tmin, y, 'serie-1', `mín ${num(tmin[n - 1])}°`),
    u.frio_c, `umbral ${num(u.frio_c)}°`, leyendaTemp);

  // Eje de fechas (abajo) y días con alerta: icono + texto, nunca solo color.
  const yFechas = ARRIBA + 3 * (ALTO_PANEL + SEP) - SEP + 22;
  const cada = Math.max(1, Math.round(n / 8));
  const fechas = dias.map((d, i) => (i % cada === 0 || i === n - 1)
    ? `<text class="eje" x="${xc(i)}" y="${yFechas}" text-anchor="middle">${esc(fechaCorta(d.fecha))}</text>` : '').join('');
  const conAlerta = dias.map((d, i) => d.alertas.length ? i : -1).filter(i => i >= 0);
  const yAlertas = yFechas + 22;
  const alertas = conAlerta.length
    ? conAlerta.map(i => `<path class="alerta" d="M${xc(i)},${yAlertas - 12}l6,10h-12z"/>`).join('') +
      `<text class="eje" x="${IZQ}" y="${yAlertas}">▲ día con alerta</text>`
    : `<text class="eje" x="${IZQ}" y="${yAlertas}">Ningún día con alerta en el periodo.</text>`;

  svg = `<svg id="grafico" viewBox="0 0 ${W} ${yAlertas + 10}" role="img" tabindex="0"
  aria-label="Histórico de ${esc(cfg.estacion)}: nieve, rachas y temperaturas de ${n} días. Usa las flechas para recorrer los días; los datos están también en la tabla.">
${banda}${pNieve}${pRacha}${pTemp}${fechas}${alertas}
<line id="cruz" class="cruz" x1="0" x2="0" y1="${ARRIBA - 6}" y2="${yFechas - 14}" visibility="hidden"/>
<rect id="zona" x="${IZQ}" y="0" width="${ANCHO}" height="${yAlertas + 10}" fill="transparent"/>
</svg>`;
}

// ---------- página ----------
const tarjeta = (etiqueta, valor, nota) => `<div class="tarjeta"><div class="t-etiqueta">${esc(etiqueta)}</div><div class="t-valor">${valor}</div>${nota ? `<div class="t-nota">${esc(nota)}</div>` : ''}</div>`;
// Cada tarjeta dice de dónde salen sus cifras: medidas por la estación, estimadas por el modelo, o una mezcla.
const origen = medidos => !resumen ? '' : medidos === 0 ? 'estimación del modelo'
  : medidos === resumen.dias ? 'medida (AEMET)' : `medida ${medidos} de ${resumen.dias} días (AEMET)`;
const nRacha = pasados.filter(d => deEstacion(d, 'racha_kmh')).length;
const nTemp = pasados.filter(d => deEstacion(d, 'tmin')).length;
const tarjetas = resumen ? `<h2 class="periodo">Últimos ${resumen.dias} días</h2><div class="tarjetas">
${tarjeta('Nieve acumulada', `${num(resumen.nieve_total_cm)} cm`, 'estimación del modelo')}
${resumen.precip_total_mm !== null ? tarjeta('Precipitación', `${num(resumen.precip_total_mm)} mm`, `medida ${conPrecip.length} de ${resumen.dias} días (AEMET)`) : ''}
${tarjeta('Racha máxima', `${num(resumen.racha_max_kmh)} km/h`, origen(nRacha))}
${tarjeta('Mínima más baja', `${num(resumen.temperatura_min_c)} °C`, origen(nTemp))}
${tarjeta('Días con alerta', `${resumen.dias_con_alerta}`, origen(resumen.medidos) === 'estimación del modelo' ? 'estimación del modelo' : 'con datos medidos y estimados')}
</div>` : '';
const filas = dias.map(d => `<tr${d.tipo === 'previsto' ? ' class="fila-prevision"' : ''}><td>${esc(diaSemana(d.fecha))} ${esc(fechaCorta(d.fecha))}</td><td>${esc(TIPOS[d.tipo] || d.tipo)}</td>
<td class="n">${num(d.tmin)}</td><td class="n">${num(d.tmax)}</td><td class="n">${num(d.nieve_cm)}</td>
<td class="n">${num(d.racha_kmh)}${d.tipo === 'medido' && !deEstacion(d, 'racha_kmh') ? ' (modelo)' : ''}</td>
<td class="n">${d.precip_mm === null ? '—' : num(d.precip_mm)}</td><td>${esc(d.alertas.join('; ') || '—')}</td></tr>`).join('\n');
const datosJs = JSON.stringify(dias.map(d => ({ f: `${diaSemana(d.fecha)} ${fechaCorta(d.fecha)}`, t: TIPOS[d.tipo] || d.tipo, n: d.nieve_cm, r: d.racha_kmh,
  rm: d.tipo === 'medido' && !deEstacion(d, 'racha_kmh'), pr: d.precip_mm, a: d.tmin, b: d.tmax, al: d.alertas })))
  .replace(/</g, '\\u003c');

const html = `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Histórico - ${esc(cfg.estacion)}</title>
<style>
.viz{color-scheme:light;--fondo:#eef3f8;--superficie:#ffffff;--texto:#191919;--texto-2:#666666;--rejilla:#e7e7e7;--base:#c2c2c2;
  --serie-1:#257de0;--serie-2:#f47230;--critico:#dc3c3d;--prevision:rgba(0,0,0,.04)}
@media (prefers-color-scheme:dark){.viz{color-scheme:dark;--fondo:#0b0b0b;--superficie:#191919;--texto:#efefef;--texto-2:#9c9c9c;
  --rejilla:#303030;--base:#474747;--serie-1:#338ced;--serie-2:#e76624;--critico:#dc3c3d;--prevision:rgba(255,255,255,.05)}}
body{margin:0}
.viz{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--fondo);color:var(--texto);padding:24px}
h1{margin:0 0 4px} .sub{color:var(--texto-2);margin:0 0 20px} a{color:var(--serie-1)}
.tarjetas{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-bottom:16px}
.tarjeta,.lienzo,details{background:var(--superficie);border-radius:12px;padding:14px 16px;box-shadow:0 1px 4px rgba(0,0,0,.08)}
.t-etiqueta{color:var(--texto-2);font-size:.9rem} .t-valor{font-size:1.6rem;font-weight:600;margin-top:4px}
.t-nota{color:var(--texto-2);font-size:.8rem;margin-top:2px}
.periodo{font-size:1rem;color:var(--texto-2);font-weight:600;margin:0 0 8px}
.lienzo{position:relative;margin-bottom:16px} svg{width:100%;height:auto;display:block;font-size:12px}
svg:focus{outline:2px solid var(--serie-1);outline-offset:4px}
.rejilla{stroke:var(--rejilla);stroke-width:1} .base{stroke:var(--base);stroke-width:1}
.eje,.unidad,.leyenda,.umbral-texto{fill:var(--texto-2)} .titulo-panel{fill:var(--texto);font-weight:600;font-size:13px}
.etiqueta{fill:var(--texto);font-size:12px} .umbral{stroke:var(--texto-2);stroke-width:1;opacity:.6}
.serie-1{fill:var(--serie-1)} .serie-2{fill:var(--serie-2)}
.linea{fill:none;stroke-width:2;stroke-linejoin:round;stroke-linecap:round}
.serie-1-linea{stroke:var(--serie-1)} .serie-2-linea{stroke:var(--serie-2)}
.punto{stroke:var(--superficie);stroke-width:2} .alerta{fill:var(--critico)} .prevision{fill:var(--prevision)}
.cruz{stroke:var(--texto-2);stroke-width:1}
#tip{position:absolute;pointer-events:none;background:var(--superficie);color:var(--texto);border-radius:8px;padding:8px 10px;
  box-shadow:0 2px 10px rgba(0,0,0,.18);font-size:13px;min-width:170px;display:none}
#tip .t{color:var(--texto-2);margin-bottom:4px} #tip .f{display:flex;gap:6px;align-items:center} #tip b{font-variant-numeric:tabular-nums}
#tip .k{width:12px;height:2px;border-radius:1px;display:inline-block} #tip .al{color:var(--texto);margin-top:4px}
table{border-collapse:collapse;width:100%;font-size:14px;margin-top:10px} th,td{text-align:left;padding:4px 10px 4px 0;border-bottom:1px solid var(--rejilla)}
td.n{text-align:right;font-variant-numeric:tabular-nums} .fila-prevision td{color:var(--texto-2)} summary{cursor:pointer}
.vacio{background:var(--superficie);border-radius:12px;padding:20px}
</style></head><body class="viz">
<h1>Histórico - ${esc(cfg.estacion)}</h1>
<p class="sub">${esc(nota)} Parte de hoy: <a href="parte-nieve-web">parte-nieve-web</a> · datos en JSON: <a href="parte-nieve-historico">parte-nieve-historico</a></p>
${n ? `${tarjetas}<div class="lienzo">${svg}<div id="tip" role="status" aria-live="polite"></div></div>
<details><summary>Ver los datos en tabla</summary>
<table><thead><tr><th>Día</th><th>Tipo</th><th>Mín °C</th><th>Máx °C</th><th>Nieve cm (modelo)</th><th>Racha km/h</th><th>Precip. mm</th><th>Alertas</th></tr></thead>
<tbody>${filas}</tbody></table></details>
<script>
(() => {
  const D = ${datosJs};
  const svg = document.getElementById('grafico'), tip = document.getElementById('tip'), cruz = document.getElementById('cruz');
  const IZQ = ${IZQ}, HUECO = ${hueco}, W = ${W};
  const fmt = v => Number(v).toLocaleString('es-ES', { maximumFractionDigits: 1 });
  let actual = -1;
  function fila(color, valor, nombre) {
    const f = document.createElement('div'); f.className = 'f';
    const k = document.createElement('span'); k.className = 'k'; k.style.background = color; f.appendChild(k);
    const b = document.createElement('b'); b.textContent = valor; f.appendChild(b);
    f.appendChild(document.createTextNode(' ' + nombre)); return f;
  }
  function mostrar(i) {
    if (i < 0 || i >= D.length) return;
    actual = i; const d = D[i], css = getComputedStyle(svg);
    const x = IZQ + HUECO * (i + 0.5);
    cruz.setAttribute('x1', x); cruz.setAttribute('x2', x); cruz.setAttribute('visibility', 'visible');
    tip.replaceChildren();
    const t = document.createElement('div'); t.className = 't'; t.textContent = d.f + ' · ' + d.t; tip.appendChild(t);
    tip.appendChild(fila(css.getPropertyValue('--serie-1'), fmt(d.n) + ' cm', 'nieve (modelo)'));
    tip.appendChild(fila(css.getPropertyValue('--serie-1'), fmt(d.r) + ' km/h', d.rm ? 'racha (modelo)' : 'racha'));
    if (d.pr !== null) tip.appendChild(fila(css.getPropertyValue('--texto-2'), fmt(d.pr) + ' mm', 'precipitación'));
    tip.appendChild(fila(css.getPropertyValue('--serie-2'), fmt(d.b) + ' °C', 'máxima'));
    tip.appendChild(fila(css.getPropertyValue('--serie-1'), fmt(d.a) + ' °C', 'mínima'));
    if (d.al.length) { const a = document.createElement('div'); a.className = 'al'; a.textContent = '▲ ' + d.al.join('; '); tip.appendChild(a); }
    const caja = svg.getBoundingClientRect(), escala = caja.width / W;
    tip.style.display = 'block';
    // A la derecha de la línea; si no cabe, a la izquierda
    const px = x * escala, ancho = tip.offsetWidth;
    tip.style.left = (px + 14 + ancho <= caja.width ? px + 14 : Math.max(0, px - ancho - 14)) + 'px';
    tip.style.top = '40px';
  }
  function ocultar() { tip.style.display = 'none'; cruz.setAttribute('visibility', 'hidden'); }
  svg.addEventListener('pointermove', e => {
    const caja = svg.getBoundingClientRect(), x = (e.clientX - caja.left) * (W / caja.width);
    mostrar(Math.max(0, Math.min(D.length - 1, Math.floor((x - IZQ) / HUECO))));
  });
  svg.addEventListener('pointerleave', ocultar);
  svg.addEventListener('blur', ocultar);
  svg.addEventListener('keydown', e => {
    if (e.key === 'ArrowRight') { mostrar(actual < 0 ? 0 : Math.min(D.length - 1, actual + 1)); e.preventDefault(); }
    if (e.key === 'ArrowLeft') { mostrar(actual < 0 ? D.length - 1 : Math.max(0, actual - 1)); e.preventDefault(); }
    if (e.key === 'Escape') ocultar();
  });
})();
</script>` : `<div class="vacio">Todavía no hay datos guardados. Se guardan al consultar el parte: abre <a href="parte-nieve-web">parte-nieve-web</a> y vuelve aquí.</div>`}
</body></html>`;

return [{ json: { html, historico, sinDatos: false } }];
