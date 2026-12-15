// Pestaña "Evolución mensual": evolución del comparativo Tarragona vs KFC mes a mes, análisis de la competencia
// y puntos a favor / en contra. No modifica el dashboard aprobado: agrega su propia pestaña y sección, usa las
// mismas clases y colores (page, kpis, card, table-box, cell-down/up, badge, var(--…)) y calcula todo en el
// navegador con reglas fijas, con los mismos criterios de la página 5:
//  - KFC: solo precios confirmados (confianza alta o validados), con correcciones de editores aplicadas y sin
//    fotos replicadas; por semana, el precio más común entre locales (sin tótem cuando hay otra fuente).
//  - Precio del mes: el de la última semana del mes en que se vio el producto (precio al cierre del mes).
//  - Tarragona: precio guardado al procesar esa semana (semanas[...].precios_tarragona); si no existe, Precio 1
//    vigente de la planilla de equivalencias.
//  - Diferencia = Tarragona − KFC; % sobre KFC. Índice de precio = Σ Tarragona / Σ KFC × 100 (mismos productos).
(function () {
  'use strict';
  var F = window.__filtroMes;
  var nav = document.querySelector('nav.tabs'), main = document.getElementById('main');
  if (!nav || !main || !F) return;

  var css = document.createElement('style');
  css.textContent = [
    '.ev-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));gap:16px}',
    '.ev-list{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:8px;max-width:78ch}',
    '.ev-list li::marker{color:var(--muted)}',
    '.ev-favor h3{color:var(--down)}.ev-contra h3{color:var(--up)}',
    '.ev-chart{width:100%;height:auto;display:block}',
    '.ev-chart text{font-size:11px;fill:var(--muted);font-family:var(--font-body)}',
    '.ev-chart .val{fill:var(--ink);font-weight:600}',
    '.ev-aviso{border-left:3px solid var(--warn);background:var(--warn-soft);color:var(--ink);padding:10px 12px;border-radius:6px;margin:0}',
  ].join('\n');
  document.head.appendChild(css);

  // ---------- pestaña y sección ----------
  var tab = document.createElement('button');
  tab.className = 'tab'; tab.setAttribute('role', 'tab'); tab.id = 'tab-evolucion'; tab.dataset.tab = 'evolucion'; tab.setAttribute('aria-selected', 'false');
  tab.innerHTML = '<span class="n">8</span>Evolución mensual';
  nav.append(tab);
  var page = document.createElement('section'); page.id = 'page-evolucion'; page.className = 'page'; page.hidden = true;
  main.append(page);

  var activa = false, obs;
  function fijar() {
    if (!activa) return;
    nav.querySelectorAll('.tab').forEach(function (b) { var v = String(b === tab); if (b.getAttribute('aria-selected') !== v) b.setAttribute('aria-selected', v); });
    main.querySelectorAll(':scope > section').forEach(function (s) { var h = s !== page; if (s.hidden !== h) s.hidden = h; });
    var ld = document.getElementById('loading'); if (ld && !ld.hidden && datos()) ld.hidden = true;
    if (obs) obs.takeRecords();
  }
  // El dashboard vuelve a mostrar su pestaña en cada actualización; mientras esta pestaña está activa se corrige.
  obs = new MutationObserver(fijar);
  obs.observe(main, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
  obs.observe(nav, { subtree: true, attributes: true, attributeFilter: ['aria-selected'] });
  tab.addEventListener('click', function () { activa = true; fijar(); render(true); if (location.hash !== '#evolucion') history.replaceState(null, '', '#evolucion'); });
  // Enlace directo (#evolucion): abrir la pestaña cuando los datos estén listos.
  if ((window.__hashInicial || location.hash) === '#evolucion') (function esperar(n) { var ld = document.getElementById('loading'); if (ld && ld.hidden) tab.click(); else if (n < 120) setTimeout(function () { esperar(n + 1); }, 250); })(0);
  nav.addEventListener('click', function (e) {
    var b = e.target.closest('.tab'); if (!b || b === tab) return;
    activa = false; page.hidden = true; tab.setAttribute('aria-selected', 'false');
  }, true);

  // ---------- helpers ----------
  var clp = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 });
  var int = new Intl.NumberFormat('es-CL');
  var p1 = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
  var signo = function (n, f) { return (n > 0 ? '+' : n < 0 ? '−' : '±') + f(Math.abs(n)); };
  var pctS = function (n) { return signo(n, function (x) { return p1.format(x); }) + '%'; };
  var clpS = function (n) { return signo(n, function (x) { return clp.format(x); }); };
  var nombreL = function (p) { return p === 'Chicken Share 8 Strips (promo)' ? 'Chicken Share (lunes a jueves)' : p; };
  var h = function (tag, attrs) {
    var e = document.createElement(tag); attrs = attrs || {};
    Object.keys(attrs).forEach(function (k) { var v = attrs[k]; if (v == null || v === false) return; if (k === 'text') e.textContent = v; else if (k === 'class') e.className = v; else e.setAttribute(k, v === true ? '' : v); });
    for (var i = 2; i < arguments.length; i++) [].concat(arguments[i]).forEach(function (c) { if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c))); });
    return e;
  };
  var modo = function (a) { var c = new Map(), best = null, n = 0; a.forEach(function (v) { c.set(v, (c.get(v) || 0) + 1); }); c.forEach(function (k, v) { if (k > n || (k === n && v < best)) { best = v; n = k; } }); return best; };
  var media = function (a) { return a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : null; };
  var confiable = function (r) { return r.confianza === 'alta' || r.validado === true; };
  var datos = function () { var e = window.__monitor && window.__monitor.estado; return e && e.data ? e.data : null; };
  var val = function (id) { var e = document.getElementById(id); return e ? e.value : ''; };

  // ---------- cálculo ----------
  function contexto(D) {
    var maestro = ((D.docs['locales/maestro'] || {}).locales) || [];
    var zonaDe = function (l) { var m = maestro.filter(function (x) { return x.local === l; })[0]; return m ? m.zona : null; };
    var local = val('sel-local'), zona = val('sel-zona');
    var enAlcance = function (l) { return (!local || l === local) && (!zona || zonaDe(l) === zona); };
    var eqDoc = D.docs['equivalencias/kfc_tga'] || {};
    var eq = new Map(); (eqDoc.pares || []).forEach(function (p) { (p.kfc_productos || (p.kfc ? [p.kfc] : [])).forEach(function (k) { if (!eq.has(k)) eq.set(k, p); }); });
    var corr = Object.keys(D.collections.correcciones || {}).map(function (k) { return D.collections.correcciones[k]; });
    return { enAlcance: enAlcance, eq: eq, sinPar: eqDoc.kfc_sin_par || [], corr: corr, alcance: local || (zona ? 'zona ' + zona : ''), nLocales: maestro.length || 102 };
  }
  function registros(D, C, sem) {
    var d = D.collections.semanas[sem] || {};
    var rep = new Set((d.fotos || []).filter(function (f) { return f.repetida_de; }).map(function (f) { return f.local + '|' + f.foto; }));
    var byId = new Map();
    C.corr.filter(function (c) { return c.semana === sem; }).sort(function (a, b) { return (a.at || '').localeCompare(b.at || ''); }).forEach(function (c) {
      var cambios = c.cambios || (c.campo ? (function () { var o = {}; o[c.campo] = c.valor_nuevo; return o; })() : {});
      byId.set(c.registro_id, Object.assign({}, byId.get(c.registro_id) || {}, cambios));
    });
    return (d.registros || []).filter(function (r) { return !rep.has(r.local + '|' + r.foto); })
      .map(function (r) { return byId.has(r.id) ? Object.assign({}, r, byId.get(r.id)) : r; })
      .filter(function (r) { return !r.descartado && confiable(r) && C.enAlcance(r.local); });
  }
  function semana(D, C, sem) {
    var regs = registros(D, C, sem), d = D.collections.semanas[sem] || {};
    var snap = (d.precios_tarragona && d.precios_tarragona.precios) || {};
    var g = new Map(), otras = new Map(), promos = [], locs = new Set();
    regs.forEach(function (r) {
      locs.add(r.local);
      if (r.marca !== 'KFC') { otras.set(r.marca, (otras.get(r.marca) || 0) + 1); return; }
      if (r.es_promo) promos.push(r);
      if (!g.has(r.producto)) g.set(r.producto, { producto: r.producto, seccion: r.seccion, panel: [], todos: [], locs: new Set() });
      var o = g.get(r.producto); o.todos.push(Number(r.precio)); if (r.soporte !== 'Tótem') o.panel.push(Number(r.precio)); o.locs.add(r.local);
    });
    var prod = new Map();
    g.forEach(function (o) {
      var kfc = modo(o.panel.length ? o.panel : o.todos), t = C.eq.get(o.producto) || null;
      var tp = t ? Number(snap[t.id] != null ? snap[t.id] : t.tga_precio) : null;
      prod.set(o.producto, { producto: o.producto, seccion: o.seccion || 'Otros', kfc: kfc, tga: t, tp: tp || null, locs: o.locs.size, sem: sem });
    });
    return { sem: sem, prod: prod, otras: otras, promos: promos, locs: locs };
  }
  function meses(D, C) {
    var por = new Map();
    Object.keys(D.collections.semanas || {}).sort().forEach(function (s) {
      var m = F.mesDe(s); if (!por.has(m)) por.set(m, []); por.get(m).push(semana(D, C, s));
    });
    var out = [];
    por.forEach(function (ws, m) {
      var prod = new Map(), otras = new Map(), locs = new Set(), promos = new Map();
      ws.forEach(function (w) {           // semanas en orden: la última semana del mes queda como precio al cierre
        w.prod.forEach(function (p, k) { prod.set(k, p); });
        w.otras.forEach(function (n, k) { otras.set(k, (otras.get(k) || 0) + n); });
        w.locs.forEach(function (l) { locs.add(l); });
        w.promos.forEach(function (r) { var k = r.producto + '|' + r.precio; if (!promos.has(k)) promos.set(k, { producto: r.producto, precio: Number(r.precio), antes: r.precio_antes ? Number(r.precio_antes) : null, condicion: r.condicion || '', locs: new Set() }); promos.get(k).locs.add(r.local); });
      });
      var comp = []; prod.forEach(function (p) { if (p.tga && p.tp && p.kfc) comp.push(Object.assign({}, p, { dif: p.tp - p.kfc, pct: (p.tp - p.kfc) / p.kfc * 100 })); });
      var sk = comp.reduce(function (a, p) { return a + p.kfc; }, 0), st = comp.reduce(function (a, p) { return a + p.tp; }, 0);
      out.push({
        mes: m, semanas: ws.map(function (w) { return w.sem; }), prod: prod, comp: comp, otras: otras, promos: promos, locs: locs,
        indice: sk ? st / sk * 100 : null, brecha: media(comp.map(function (p) { return p.pct; })),
        barato: comp.filter(function (p) { return p.dif < 0; }).length, caro: comp.filter(function (p) { return p.dif > 0; }).length, igual: comp.filter(function (p) { return p.dif === 0; }).length,
        sinEq: [].concat(Array.from(prod.values()).filter(function (p) { return !p.tga; })),
      });
    });
    return out;
  }

  // ---------- gráfico: índice de precio mensual (una serie) ----------
  function grafico(ms) {
    var pts = ms.filter(function (m) { return m.indice != null; });
    if (!pts.length) return h('div', { class: 'empty', text: 'Aún no hay productos comparables para graficar.' });
    var W = 1000, H = 240, L = 44, R = 16, T = 22, B = 34, PAD = 70;
    var vals = pts.map(function (m) { return m.indice; }).concat([100]);
    var lo = Math.floor((Math.min.apply(null, vals) - 3) / 5) * 5, hi = Math.ceil((Math.max.apply(null, vals) + 3) / 5) * 5;
    var x = function (i) { return pts.length === 1 ? (L + W - R) / 2 : L + PAD + i * (W - L - R - 2 * PAD) / (pts.length - 1); };
    var y = function (v) { return T + (hi - v) * (H - T - B) / (hi - lo); };
    var NS = 'http://www.w3.org/2000/svg';
    var s = function (tag, a, txt) { var e = document.createElementNS(NS, tag); Object.keys(a).forEach(function (k) { e.setAttribute(k, a[k]); }); if (txt != null) e.textContent = txt; return e; };
    var svg = s('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'ev-chart', role: 'img', 'aria-label': 'Índice de precio Tarragona vs KFC por mes (100 = mismo precio)' });
    for (var v = lo; v <= hi; v += 5) {
      svg.append(s('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: 'var(--line)', 'stroke-width': v === 100 ? 1.5 : 1, 'stroke-dasharray': v === 100 ? '4 3' : '' }));
      svg.append(s('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end' }, String(v)));
    }
    svg.append(s('text', { x: W - R, y: y(100) + 14, 'text-anchor': 'end' }, '100 = mismo precio'));
    if (pts.length > 1) svg.append(s('polyline', { points: pts.map(function (m, i) { return x(i) + ',' + y(m.indice); }).join(' '), fill: 'none', stroke: 'var(--accent)', 'stroke-width': 2, 'stroke-linejoin': 'round' }));
    pts.forEach(function (m, i) {
      var g = s('g', {});
      g.append(s('title', {}, F.mesTxt(m.mes) + ': índice ' + p1.format(m.indice) + ' · brecha promedio ' + pctS(m.brecha) + ' · ' + m.comp.length + ' productos'));
      g.append(s('circle', { cx: x(i), cy: y(m.indice), r: 12, fill: 'transparent' }));
      g.append(s('circle', { cx: x(i), cy: y(m.indice), r: 5, fill: 'var(--accent)', stroke: 'var(--surface)', 'stroke-width': 2 }));
      g.append(s('text', { x: x(i), y: y(m.indice) - 10, 'text-anchor': 'middle', class: 'val' }, p1.format(m.indice)));
      g.append(s('text', { x: x(i), y: H - 12, 'text-anchor': 'middle' }, F.mesTxt(m.mes)));
      svg.append(g);
    });
    return svg;
  }

  var kpi = function (label, value, sub) { return h('div', { class: 'kpi' }, h('span', { class: 'kpi-label', text: label }), h('span', { class: 'kpi-val', text: value }), h('span', { class: 'kpi-delta', text: sub || '' })); };
  var tabla = function (cols, filas) {
    return h('div', { class: 'table-box' }, h('table', {}, h('thead', {}, h('tr', {}, cols.map(function (c) { return h('th', { class: c[1] || '', text: c[0] }); }))), h('tbody', {}, filas)));
  };
  var celdaDif = function (dif, pct) { return h('td', { class: 'num' + (dif < 0 ? ' cell-down' : dif > 0 ? ' cell-up' : '') }, dif === 0 ? 'igual' : clpS(dif), dif ? h('div', { class: 'note', text: pctS(pct) }) : null); };

  // ---------- render ----------
  var ultima = '';
  function render(forzar) {
    var D = datos();
    if (!activa || !D) return;
    var clave = (window.__vistaDelivery ? 'd|' : 'p|') + D.version + '|' + val('sel-mes') + '|' + val('sel-zona') + '|' + val('sel-local');
    if (!forzar && clave === ultima) return; ultima = clave;
    var C = contexto(D), ms = meses(D, C);
    var i = ms.map(function (m) { return m.mes; }).indexOf(val('sel-mes')); if (i < 0) i = ms.length - 1;
    var M = ms[i], P = i > 0 ? ms[i - 1] : null;
    var head = h('div', { class: 'page-head' }, h('h2', { text: 'Evolución mensual' }),
      h('p', { text: (M ? F.mesTxt(M.mes) : 'Sin datos') + (P ? ' vs ' + F.mesTxt(P.mes) : '') + (C.alcance ? ' · ' + C.alcance : ' · todos los locales') }));
    if (!M) { page.replaceChildren(head, h('div', { class: 'empty', text: 'Aún no hay semanas procesadas.' })); return; }

    var aviso = [];
    if (M.locs.size < 10) aviso.push('Este mes reportaron ' + M.locs.size + ' de ' + C.nLocales + ' locales: los resultados son indicativos, no representan a toda la red.');
    if (!P) aviso.push('No hay un mes anterior con datos: la variación mes a mes aparecerá cuando haya al menos dos meses procesados.');
    var nSnap = M.semanas.filter(function (s) { return (D.collections.semanas[s] || {}).precios_tarragona; }).length;
    if (nSnap < M.semanas.length) aviso.push('Precio Tarragona: en ' + (M.semanas.length - nSnap) + ' semana(s) se usa el Precio 1 vigente de la planilla (no hay precio guardado al procesar).');

    var dIdx = P && P.indice != null && M.indice != null ? M.indice - P.indice : null;
    var kp = h('div', { class: 'kpis' },
      kpi('Índice de precio', M.indice != null ? p1.format(M.indice) : '—', M.indice == null ? 'sin productos comparables' : (M.indice < 100 ? 'Tarragona ' + p1.format(100 - M.indice) + '% más barato en la canasta' : M.indice > 100 ? 'Tarragona ' + p1.format(M.indice - 100) + '% más caro en la canasta' : 'misma canasta') + (dIdx != null ? ' · ' + signo(dIdx, function (x) { return p1.format(x); }) + ' pts vs mes anterior' : '')),
      kpi('Brecha promedio', M.brecha != null ? pctS(M.brecha) : '—', 'promedio de (Tarragona − KFC) / KFC' + (P && P.brecha != null && M.brecha != null ? ' · antes ' + pctS(P.brecha) : '')),
      kpi('Productos comparables', int.format(M.comp.length), M.barato + ' más baratos · ' + M.caro + ' más caros' + (M.igual ? ' · ' + M.igual + ' iguales' : '')),
      kpi('Cobertura', int.format(M.locs.size) + (M.locs.size === 1 ? ' local' : ' locales'), M.semanas.length + (M.semanas.length === 1 ? ' semana: ' : ' semanas: ') + M.semanas.map(F.semanaTxt).join(', ')));

    var cardChart = h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', { text: 'Índice de precio por mes' })),
      h('p', { class: 'note', text: 'Σ precio Tarragona ÷ Σ precio KFC × 100, sobre los productos con equivalente vistos en el mes. Bajo 100: Tarragona más barato. Pasa el cursor por un punto para ver el detalle.' }),
      grafico(ms),
      tabla([['Mes'], ['Semanas', 'num'], ['Locales', 'num'], ['Comparables', 'num'], ['Índice', 'num'], ['Brecha prom.', 'num'], ['Más barato', 'num'], ['Más caro', 'num']],
        ms.slice().reverse().map(function (m) { return h('tr', {}, h('td', { text: F.mesTxt(m.mes) }), h('td', { class: 'num', text: m.semanas.length }), h('td', { class: 'num', text: m.locs.size }), h('td', { class: 'num', text: m.comp.length }), h('td', { class: 'num', text: m.indice != null ? p1.format(m.indice) : '—' }), h('td', { class: 'num', text: m.brecha != null ? pctS(m.brecha) : '—' }), h('td', { class: 'num', text: m.barato }), h('td', { class: 'num', text: m.caro })); })));

    // variación de la diferencia por producto vs mes anterior
    var cardVar = h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', { text: 'Variación de la diferencia de precio por producto' }), P ? h('span', { class: 'badge neutral', text: F.mesTxt(P.mes) + ' → ' + F.mesTxt(M.mes) }) : null));
    var vari = [];
    if (P) {
      var prev = new Map(P.comp.map(function (p) { return [p.producto, p]; }));
      M.comp.forEach(function (p) { var a = prev.get(p.producto); if (a) vari.push({ p: p, a: a, cambio: p.dif - a.dif }); });
      vari.sort(function (x, y) { return Math.abs(y.cambio) - Math.abs(x.cambio) || x.p.producto.localeCompare(y.p.producto); });
    }
    if (!P) cardVar.append(h('div', { class: 'empty', text: 'Se necesita un mes anterior con datos para calcular la variación.' }));
    else if (!vari.length) cardVar.append(h('div', { class: 'empty', text: 'No hay productos comparables vistos en ambos meses.' }));
    else {
      cardVar.append(h('p', { class: 'note', text: 'Cambio de la diferencia (Tarragona − KFC) entre el cierre de cada mes. Negativo (verde): la posición de Tarragona mejoró, porque KFC subió o Tarragona bajó.' }));
      cardVar.append(tabla([['Producto KFC / Tarragona'], ['KFC antes', 'num'], ['KFC ahora', 'num'], ['Tarragona antes', 'num'], ['Tarragona ahora', 'num'], ['Diferencia antes', 'num'], ['Diferencia ahora', 'num'], ['Cambio', 'num']],
        vari.map(function (v) {
          return h('tr', {}, h('td', {}, h('strong', { text: nombreL(v.p.producto) }), h('div', { class: 'note', text: v.p.tga.tga })),
            h('td', { class: 'num', text: clp.format(v.a.kfc) }), h('td', { class: 'num', text: clp.format(v.p.kfc) }),
            h('td', { class: 'num', text: clp.format(v.a.tp) }), h('td', { class: 'num', text: clp.format(v.p.tp) }),
            h('td', { class: 'num', text: clpS(v.a.dif) }), h('td', { class: 'num', text: clpS(v.p.dif) }),
            h('td', { class: 'num' + (v.cambio < 0 ? ' cell-down' : v.cambio > 0 ? ' cell-up' : ''), text: v.cambio ? clpS(v.cambio) : 'sin cambio' }));
        })));
    }

    // por sección
    var sec = new Map(); M.comp.forEach(function (p) { if (!sec.has(p.seccion)) sec.set(p.seccion, []); sec.get(p.seccion).push(p); });
    var secRows = Array.from(sec.entries()).map(function (e) {
      var a = e[1], sk = a.reduce(function (x, p) { return x + p.kfc; }, 0), st = a.reduce(function (x, p) { return x + p.tp; }, 0);
      return { s: e[0], n: a.length, idx: st / sk * 100, br: media(a.map(function (p) { return p.pct; })), b: a.filter(function (p) { return p.dif < 0; }).length, c: a.filter(function (p) { return p.dif > 0; }).length };
    }).sort(function (x, y) { return x.idx - y.idx; });
    var cardSec = h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', { text: 'Posición por sección del menú' })),
      secRows.length ? tabla([['Sección'], ['Productos', 'num'], ['Índice', 'num'], ['Brecha prom.', 'num'], ['Más barato', 'num'], ['Más caro', 'num']],
        secRows.map(function (r) { return h('tr', {}, h('td', { text: r.s }), h('td', { class: 'num', text: r.n }), h('td', { class: 'num' + (r.idx < 100 ? ' cell-down' : r.idx > 100 ? ' cell-up' : ''), text: p1.format(r.idx) }), h('td', { class: 'num', text: pctS(r.br) }), h('td', { class: 'num', text: r.b }), h('td', { class: 'num', text: r.c })); }))
        : h('div', { class: 'empty', text: 'Sin productos comparables este mes.' }));

    // puntos a favor / en contra (reglas fijas)
    var top = function (arr, n) { return arr.slice(0, n); };
    var baratos = M.comp.filter(function (p) { return p.dif < 0; }).sort(function (a, b) { return a.pct - b.pct; });
    var caros = M.comp.filter(function (p) { return p.dif > 0; }).sort(function (a, b) { return b.pct - a.pct; });
    var favor = [], contra = [];
    if (M.indice != null && M.indice < 100) favor.push('En la canasta comparable Tarragona es ' + p1.format(100 - M.indice) + '% más barato que KFC (índice ' + p1.format(M.indice) + ', ' + M.comp.length + ' productos).');
    if (M.indice != null && M.indice > 100) contra.push('En la canasta comparable Tarragona es ' + p1.format(M.indice - 100) + '% más caro que KFC (índice ' + p1.format(M.indice) + ', ' + M.comp.length + ' productos).');
    if (dIdx != null && dIdx < 0) favor.push('La posición de precio mejoró ' + p1.format(-dIdx) + ' pts respecto de ' + F.mesTxt(P.mes) + '.');
    if (dIdx != null && dIdx > 0) contra.push('La posición de precio empeoró ' + p1.format(dIdx) + ' pts respecto de ' + F.mesTxt(P.mes) + '.');
    if (baratos.length) favor.push('Más baratos que KFC: ' + top(baratos, 5).map(function (p) { return p.tga.tga + ' vs ' + nombreL(p.producto) + ' (' + clpS(p.dif) + ', ' + pctS(p.pct) + ')'; }).join('; ') + (baratos.length > 5 ? '; y ' + (baratos.length - 5) + ' más.' : '.'));
    if (caros.length) contra.push('Más caros que KFC: ' + top(caros, 5).map(function (p) { return p.tga.tga + ' vs ' + nombreL(p.producto) + ' (' + clpS(p.dif) + ', ' + pctS(p.pct) + ')'; }).join('; ') + (caros.length > 5 ? '; y ' + (caros.length - 5) + ' más.' : '.'));
    secRows.filter(function (r) { return r.idx < 100; }).forEach(function (r) { favor.push('Sección ' + r.s + ': Tarragona más barato en promedio (índice ' + p1.format(r.idx) + ', ' + r.n + ' productos).'); });
    secRows.filter(function (r) { return r.idx > 100; }).forEach(function (r) { contra.push('Sección ' + r.s + ': Tarragona más caro en promedio (índice ' + p1.format(r.idx) + ', ' + r.n + ' productos).'); });
    if (P) {
      var subK = [], bajK = [];
      M.prod.forEach(function (p, k) { var a = P.prod.get(k); if (a && a.kfc !== p.kfc) (p.kfc > a.kfc ? subK : bajK).push({ n: nombreL(k), a: a.kfc, b: p.kfc }); });
      var lista = function (a) { return a.slice(0, 5).map(function (x) { return x.n + ' (' + clp.format(x.a) + ' → ' + clp.format(x.b) + ')'; }).join('; ') + (a.length > 5 ? '; y ' + (a.length - 5) + ' más' : ''); };
      if (subK.length) favor.push('KFC subió el precio de ' + subK.length + ' producto(s): ' + lista(subK) + '.');
      if (bajK.length) contra.push('KFC bajó el precio de ' + bajK.length + ' producto(s): ' + lista(bajK) + '.');
    }
    var pr = Array.from(M.promos.values()).sort(function (a, b) { return b.locs.size - a.locs.size; });
    if (pr.length) contra.push('KFC tuvo ' + pr.length + ' promoción(es) confirmada(s): ' + pr.slice(0, 5).map(function (x) { return nombreL(x.producto) + ' a ' + clp.format(x.precio) + (x.antes ? ' (antes ' + clp.format(x.antes) + ')' : '') + (x.condicion ? ', ' + x.condicion : ''); }).join('; ') + (pr.length > 5 ? '; y ' + (pr.length - 5) + ' más' : '') + '.');
    if (M.sinEq.length) contra.push(M.sinEq.length + ' producto(s) KFC vistos este mes no tienen equivalente Tarragona en la planilla: ' + M.sinEq.slice(0, 6).map(function (p) { return nombreL(p.producto); }).join(', ') + (M.sinEq.length > 6 ? ' y ' + (M.sinEq.length - 6) + ' más' : '') + '. Son espacios de la oferta KFC sin respuesta directa o pares por definir con Comercial.');
    if (!favor.length) favor.push('Sin puntos a favor con los datos del mes.');
    if (!contra.length) contra.push('Sin puntos en contra con los datos del mes.');
    var pf = h('div', { class: 'ev-grid' },
      h('section', { class: 'card ev-favor' }, h('div', { class: 'card-head' }, h('h3', { text: '✓ Puntos a favor de Tarragona' })), h('ul', { class: 'ev-list' }, favor.map(function (t) { return h('li', { text: t }); }))),
      h('section', { class: 'card ev-contra' }, h('div', { class: 'card-head' }, h('h3', { text: '✕ Puntos en contra' })), h('ul', { class: 'ev-list' }, contra.map(function (t) { return h('li', { text: t }); }))));

    // detalle completo del mes
    var orden = M.comp.slice().sort(function (a, b) { return a.seccion.localeCompare(b.seccion) || a.pct - b.pct; });
    var last = null, filas = [];
    orden.forEach(function (p) {
      if (p.seccion !== last) { filas.push(h('tr', { class: 'grp' }, h('td', { colspan: '6', text: p.seccion }))); last = p.seccion; }
      filas.push(h('tr', {}, h('td', {}, h('strong', { text: nombreL(p.producto) }), h('div', { class: 'note', text: p.locs + (p.locs === 1 ? ' local' : ' locales') + ' · ' + F.semanaTxt(p.sem) })),
        h('td', { class: 'num', text: clp.format(p.kfc) }), h('td', { text: p.tga.tga }), h('td', { class: 'num', text: clp.format(p.tp) }), celdaDif(p.dif, p.pct),
        h('td', { class: 'note', text: p.dif < 0 ? 'Tarragona más barato' : p.dif > 0 ? 'Tarragona más caro' : 'Mismo precio' })));
    });
    var cardDet = h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', { text: 'Comparativo del mes (precio al cierre)' })),
      filas.length ? tabla([['Producto KFC'], ['Precio KFC', 'num'], ['Producto Tarragona'], ['Precio Tarragona', 'num'], ['Diferencia', 'num'], ['']], filas) : h('div', { class: 'empty', text: 'Sin productos comparables este mes.' }));

    var otras = Array.from(M.otras.entries());
    var cardOtras = otras.length ? h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', { text: 'Otras marcas observadas' })),
      h('p', { class: 'note', text: otras.map(function (e) { return e[0] + ': ' + e[1] + ' precios confirmados'; }).join(' · ') })) : null;

    var nota = h('p', { class: 'note', text: 'Cálculo con reglas fijas en la página (sin Claude): KFC = precio confirmado más común por semana (sin tótem cuando hay otra fuente), con correcciones de editores y sin fotos replicadas; el mes toma la última semana en que se vio cada producto. Tarragona = precio guardado al procesar la semana o, si no existe, Precio 1 de la planilla de equivalencias. Respeta los filtros de zona y local.' });
    page.replaceChildren.apply(page, [head].concat(aviso.length ? [h('div', { class: 'card' }, aviso.map(function (t) { return h('p', { class: 'ev-aviso', text: t }); }))] : [], [kp, cardChart, pf, cardVar, cardSec, cardDet], cardOtras ? [cardOtras] : [], [nota]));
    fijar();
  }
  setInterval(function () { render(false); }, 700);
  window.__evolucionRender = function () { render(true); };
})();
