/* Descarga a Excel de todas las tablas del dashboard (pedido 2026-12-01).
   Agrega un botón "Descargar Excel" sobre cada tabla (.table-box) de cualquier pestaña, incluidas las que se dibujan
   después (MutationObserver). Exporta lo que se ve: respeta filtros y búsquedas (filas ocultas no van).
   La librería SheetJS se carga solo al primer clic desde /vendor/xlsx.full.min.js (servida por el servidor). */
(function () {
  'use strict';
  var css = document.createElement('style');
  css.textContent = '.xls-bar{display:flex;justify-content:flex-end;margin:4px 0 4px}' +
    '.xls-btn{appearance:none;font:600 12px var(--font-body,inherit);color:var(--accent);background:transparent;border:1px solid var(--line);border-radius:999px;padding:3px 10px;cursor:pointer}' +
    '.xls-btn:hover{border-color:var(--accent)}.xls-btn:focus-visible{outline:2px solid var(--accent);outline-offset:2px}.xls-btn[disabled]{opacity:.6;cursor:wait}';
  document.head.appendChild(css);

  var cargando = null;
  function cargarXLSX() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    if (cargando) return cargando;
    cargando = new Promise(function (ok, mal) {
      var s = document.createElement('script'); s.src = '/vendor/xlsx.full.min.js';
      s.onload = function () { window.XLSX ? ok(window.XLSX) : mal(new Error('sin XLSX')); };
      s.onerror = function () { cargando = null; mal(new Error('No se pudo cargar la librería de Excel')); };
      document.head.appendChild(s);
    });
    return cargando;
  }

  var limpiar = function (t) { return String(t || '').replace(/[▲▼↕]/g, '').replace(/\s+/g, ' ').trim(); };
  /* valor de una celda: el dato principal, sin notas, etiquetas ni botones; montos CLP como número */
  function valor(td) {
    var chips = td.querySelectorAll('.chip');
    if (chips.length) return { v: [].map.call(chips, function (c) { return limpiar(c.textContent); }).join(', ') };
    var c = td.cloneNode(true);
    c.querySelectorAll('.note, .pill, .tsup, .hl-tag, .detalle, .bar, svg, details, .xls-bar, .weeks').forEach(function (n) { n.remove(); });
    var t = limpiar(c.textContent);
    if (!t && td.querySelector('.weeks')) t = [].filter.call(td.querySelectorAll('.wk'), function (w) { return w.classList.contains('on'); }).map(function (w) { return w.textContent; }).join(', ');
    var m = /^([−+-]?)\s?\$\s?([\d.]+)$/.exec(t);
    if (m) return { v: Number(m[2].replace(/\./g, '')) * (m[1] === '−' || m[1] === '-' ? -1 : 1), z: '"$"#,##0;-"$"#,##0' };
    if (/^\d{1,3}(\.\d{3})+$|^\d+$/.test(t)) return { v: Number(t.replace(/\./g, '')) };
    m = /^([−+-]?)(\d+(?:,\d+)?)\s?%$/.exec(t);
    if (m) return { v: Number(m[2].replace(',', '.')) / 100 * (m[1] === '−' || m[1] === '-' ? -1 : 1), z: '0.0%' };
    return { v: t };
  }

  function tituloDe(box) {
    var card = box.closest('section.card, .card, section');
    var h = card && card.querySelector('h3, h2');
    var page = box.closest('main > section');
    var ph = page && page.querySelector('.page-head h2');
    return limpiar((h && h.textContent) || (ph && ph.textContent) || 'Tabla');
  }

  function aHoja(table) {
    var XLSX = window.XLSX;
    var heads = [].map.call(table.querySelectorAll('thead tr:first-child th'), function (th) { var c = th.cloneNode(true); c.querySelectorAll('.hl-tag').forEach(function (n) { n.remove(); }); return limpiar(c.textContent); });
    var filas = [], conGrupo = false, grupo = '';
    table.querySelectorAll('tbody tr').forEach(function (tr) {
      if (tr.hidden) return;
      if (tr.classList.contains('grp')) { grupo = limpiar(tr.textContent); conGrupo = true; return; }
      filas.push({ g: grupo, celdas: [].map.call(tr.cells, valor) });
    });
    var aoa = [(conGrupo ? ['Sección'] : []).concat(heads.map(function (h, i) { return h || 'Columna ' + (i + 1); }))];
    filas.forEach(function (f) { aoa.push((conGrupo ? [f.g] : []).concat(f.celdas.map(function (c) { return c.v; }))); });
    var ws = XLSX.utils.aoa_to_sheet(aoa);
    filas.forEach(function (f, r) {
      f.celdas.forEach(function (c, j) { if (c.z) { var ref = XLSX.utils.encode_cell({ r: r + 1, c: j + (conGrupo ? 1 : 0) }); if (ws[ref]) ws[ref].z = c.z; } });
    });
    ws['!cols'] = aoa[0].map(function (_, j) { var w = 8; aoa.forEach(function (row) { var s = row[j] == null ? '' : String(row[j]); w = Math.max(w, Math.min(60, s.length + 2)); }); return { wch: w }; });
    ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(0, aoa.length - 1), c: aoa[0].length - 1 } }) };
    return { ws: ws, n: filas.length };
  }

  function nombreArchivo(titulo) {
    var sel = document.getElementById('sel-semana'); var sem = sel && sel.value ? sel.value : new Date().toISOString().slice(0, 10);
    var loc = document.getElementById('sel-local'), zon = document.getElementById('sel-zona');
    var filtro = (loc && loc.value) || (zon && zon.value) || '';
    return ('Monitor precios - ' + titulo + (filtro ? ' - ' + filtro : '') + ' - ' + sem).replace(/[\\/:*?"<>|]/g, '-').slice(0, 150) + '.xlsx';
  }

  function descargar(box, btn) {
    var table = box.querySelector('table'); if (!table) return;
    var txt = btn.textContent; btn.disabled = true; btn.textContent = 'Preparando…';
    cargarXLSX().then(function (XLSX) {
      var titulo = tituloDe(box); var h = aHoja(table);
      var wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, h.ws, titulo.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Datos');
      XLSX.writeFile(wb, nombreArchivo(titulo));
      btn.textContent = '✓ Descargado (' + h.n + ' filas)';
    }).catch(function (e) { btn.textContent = 'No se pudo descargar'; console.error(e); })
      .finally(function () { setTimeout(function () { btn.disabled = false; btn.textContent = txt; }, 1800); });
  }

  function enganchar(root) {
    (root || document).querySelectorAll('.table-box').forEach(function (box) {
      if (box.dataset.xls || !box.querySelector('table')) return;
      box.dataset.xls = '1';
      var btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'xls-btn'; btn.textContent = '⬇ Descargar Excel';
      btn.title = 'Descargar esta tabla a Excel (con los filtros actuales)';
      btn.addEventListener('click', function () { descargar(box, btn); });
      var bar = document.createElement('div'); bar.className = 'xls-bar'; bar.appendChild(btn);
      box.parentNode.insertBefore(bar, box);
    });
  }

  var main = document.getElementById('main') || document.body;
  var pend = false;
  new MutationObserver(function () { if (pend) return; pend = true; requestAnimationFrame(function () { pend = false; enganchar(main); }); })
    .observe(main, { childList: true, subtree: true });
  enganchar(main);
})();
