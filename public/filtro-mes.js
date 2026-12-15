// Filtro Mes → Semana en la barra superior del dashboard.
// No modifica el dashboard aprobado: agrega un selector "Mes" antes del selector de semana existente
// (#sel-semana) y, cada vez que el dashboard vuelve a dibujar las semanas, deja solo las del mes elegido
// y las rotula como en SharePoint ("Semana 1 · 2 al 8 nov").
// Regla de mes (la misma de lib/nombres.js, SEMANA_N=jueves): una semana (lunes a domingo) pertenece al mes
// donde cae su jueves; la Semana 1 es la primera cuyo jueves cae en el mes.
(function () {
  'use strict';
  var MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
  var MES3 = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  var dia = function (s, n) { return new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10) + n)); };
  var mesDe = function (s) { var j = dia(s, 3); return j.getUTCFullYear() + '-' + String(j.getUTCMonth() + 1).padStart(2, '0'); };
  var numSemana = function (s) { return Math.floor((dia(s, 3).getUTCDate() - 1) / 7) + 1; };
  var mesTxt = function (m) { return MESES[+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4); };
  var rango = function (s) {
    var a = dia(s, 0), b = dia(s, 6);
    return a.getUTCMonth() === b.getUTCMonth()
      ? a.getUTCDate() + ' al ' + b.getUTCDate() + ' ' + MES3[b.getUTCMonth()]
      : a.getUTCDate() + ' ' + MES3[a.getUTCMonth()] + ' al ' + b.getUTCDate() + ' ' + MES3[b.getUTCMonth()];
  };
  var semanaTxt = function (s) { return 'Semana ' + numSemana(s) + ' · ' + rango(s); };
  window.__filtroMes = { mesDe: mesDe, numSemana: numSemana, mesTxt: mesTxt, semanaTxt: semanaTxt };

  var sel = document.getElementById('sel-semana');
  if (!sel) return;
  var semanas = function () {
    var e = window.__monitor && window.__monitor.estado;
    return e && e.data ? Object.keys(e.data.collections.semanas || {}).sort() : [];
  };

  var labSem = sel.closest('label');
  if (labSem && labSem.firstChild && labSem.firstChild.nodeType === 3) labSem.firstChild.textContent = 'Semana ';
  var sm = document.createElement('select'); sm.id = 'sel-mes'; sm.setAttribute('aria-label', 'Mes');
  var labMes = document.createElement('label'); labMes.htmlFor = 'sel-mes'; labMes.append('Mes ', sm);
  (labSem || sel).before(labMes);

  var obs;
  function aplicar() {
    var todas = semanas();
    if (!todas.length) { if (sm.dataset.firma) { sm.replaceChildren(); sm.dataset.firma = ''; } return; }
    var actual = sel.value && todas.indexOf(sel.value) >= 0 ? sel.value : todas[todas.length - 1];
    var mes = mesDe(actual);
    var meses = []; todas.forEach(function (s) { var m = mesDe(s); if (meses.indexOf(m) < 0) meses.push(m); });
    meses.sort().reverse();
    var firma = meses.join(',');
    if (sm.dataset.firma !== firma) {
      sm.replaceChildren.apply(sm, meses.map(function (m) {
        var o = document.createElement('option'); o.value = m;
        var n = todas.filter(function (s) { return mesDe(s) === m; }).length;
        o.textContent = mesTxt(m) + ' (' + n + (n === 1 ? ' semana)' : ' semanas)'); return o;
      }));
      sm.dataset.firma = firma;
    }
    sm.value = mes;
    // Deja en #sel-semana solo las semanas del mes, con rótulo "Semana N · rango".
    Array.prototype.slice.call(sel.options).forEach(function (o) {
      if (mesDe(o.value) !== mes) o.remove();
      else { o.textContent = semanaTxt(o.value); o.title = o.value; }
    });
    sel.value = actual;
    if (obs) obs.takeRecords();
  }
  obs = new MutationObserver(aplicar);
  obs.observe(sel, { childList: true });
  sm.addEventListener('change', function () {
    var del = semanas().filter(function (s) { return mesDe(s) === sm.value; });
    if (!del.length) return;
    // Agrega la última semana del mes (si no está) y la elige con el mismo evento que usa el dashboard.
    var w = del[del.length - 1];
    if (!Array.prototype.some.call(sel.options, function (o) { return o.value === w; })) { var o = document.createElement('option'); o.value = w; sel.append(o); obs.takeRecords(); }
    sel.value = w;
    sel.dispatchEvent(new Event('change'));
  });
  aplicar();
})();
