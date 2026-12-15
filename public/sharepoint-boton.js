// Botón "Procesar fotos de SharePoint": se agrega a la barra superior del dashboard, solo para administradores.
// El proceso es manual y a demanda (cada ~15 días): se marcan las semanas y se procesan una tras otra.
// No modifica el dashboard aprobado: usa sus mismas clases y colores (btn, note, badge, table, var(--…)).
(function () {
  'use strict';
  var css = document.createElement('style');
  css.textContent = [
    '.sp-btn{white-space:nowrap}',
    '#sp-abrir[hidden]{display:none !important}',
    '#vista-carga{position:fixed;inset:0;z-index:50;display:flex;flex-direction:column;gap:12px;align-items:center;justify-content:center;background:color-mix(in srgb, var(--bg) 78%, transparent);color:var(--ink)}',
    '#vista-carga[hidden]{display:none !important}',
    '.vc-spin{width:36px;height:36px;border:3px solid var(--line);border-top-color:var(--accent);border-radius:50%;animation:vc-giro .7s linear infinite}',
    '@keyframes vc-giro{to{transform:rotate(360deg)}}',
    'dialog.sp{border:1px solid var(--line);border-radius:var(--radius);background:var(--surface);color:var(--ink);padding:0;width:min(920px,calc(100vw - 32px));max-height:calc(100vh - 48px)}',
    'dialog.sp::backdrop{background:rgba(10,14,20,.45)}',
    '.sp-in{display:flex;flex-direction:column;gap:14px;padding:18px}',
    '.sp-head{display:flex;justify-content:space-between;gap:12px;align-items:baseline;flex-wrap:wrap}',
    '.sp-head h3{font-family:var(--font-display);font-size:19px;margin:0}',
    '.sp-row{display:flex;flex-wrap:wrap;gap:10px;align-items:end}',
    '.sp-row select{min-width:min(100%,320px)}',
    '.sp-prog{height:10px;background:var(--surface-2);border:1px solid var(--line);border-radius:999px;overflow:hidden}',
    '.sp-prog>span{display:block;height:100%;background:var(--accent);width:0;transition:width .3s}',
    '.sp-log{max-height:220px;overflow:auto;font-size:12.5px;display:flex;flex-direction:column;gap:2px;background:var(--surface-2);border:1px solid var(--line);border-radius:8px;padding:8px 10px}',
    '.sp-log .error{color:var(--up)}.sp-log .ok{color:var(--down)}.sp-log .aviso{color:var(--warn)}',
    '.sp .table-box{max-height:300px;overflow:auto}',
    '.sp label.chk{display:flex;gap:6px;align-items:center;font-size:12.5px;color:var(--muted)}',
    '.sp-sems{display:flex;flex-direction:column;gap:4px;max-height:220px;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:8px 10px;background:var(--surface-2)}',
    '.sp-sems label{display:flex;gap:8px;align-items:center;font-size:13px}',
    '.sp details summary{cursor:pointer;color:var(--accent);font-weight:600;font-size:13px}',
    '.sp details[open]>.sp-row{margin-top:10px}',
  ].join('\n');
  document.head.appendChild(css);

  var SUB_PRESENCIAL = 'Tarragona · Fotos de menús de la competencia reportadas por los locales';
  var SUB_DELIVERY = 'Tarragona · Delivery: productos Tarragona (PedidosYa, Uber, Rappi y web) frente a precios KFC delivery';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  function cargaEl() {
    var n = document.getElementById('vista-carga');
    if (n) return n;
    n = document.createElement('div');
    n.id = 'vista-carga'; n.hidden = true; n.setAttribute('role', 'status'); n.setAttribute('aria-live', 'polite');
    n.innerHTML = '<span class="vc-spin" aria-hidden="true"></span><span>Cambiando de vista…</span>';
    document.body.appendChild(n);
    return n;
  }
  function aplicarVista() {
    var on = !!window.__vistaDelivery;
    ['lienzo', 'auditoria'].forEach(function (id) { var t = document.getElementById('tab-' + id); if (t) t.hidden = on; });
    var proc = document.getElementById('sp-abrir'); if (proc) proc.hidden = on;
    var sub = document.querySelector('.brand p'); if (sub) sub.textContent = on ? SUB_DELIVERY : SUB_PRESENCIAL;
    var b = document.getElementById('sp-delivery');
    if (b) { b.textContent = on ? 'Presencial' : 'Delivery'; b.title = on ? 'Volver a la vista de tienda' : 'Ver la vista delivery'; }
    if (window.__monitor && window.__monitor.reemitir) window.__monitor.reemitir();
    if (window.__evolucionRender) window.__evolucionRender();
  }
  function toggleVista() {
    var capa = cargaEl(); if (!capa.hidden) return;
    var b = document.getElementById('sp-delivery');
    capa.hidden = false; if (b) b.disabled = true;
    requestAnimationFrame(function () {
      window.__vistaDelivery = !window.__vistaDelivery;
      try { sessionStorage.setItem('vista', window.__vistaDelivery ? 'delivery' : 'presencial'); } catch (e) { /* sin storage: vale solo esta carga */ }
      aplicarVista();
      setTimeout(function () { capa.hidden = true; if (b) b.disabled = false; }, 450);
    });
  }
  aplicarVista();
  var h = function (tag, attrs, kids) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) { var v = attrs[k]; if (v == null || v === false) return; if (k === 'text') e.textContent = v; else if (k === 'class') e.className = v; else if (k.indexOf('on') === 0) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v); });
    (kids || []).forEach(function (c) { if (c != null) e.append(c.nodeType ? c : document.createTextNode(String(c))); });
    return e;
  };
  function api(metodo, ruta, cuerpo) {
    if (window.__vistaDelivery && metodo !== 'GET' && (ruta.indexOf('/api/db') === 0 || ruta.indexOf('/api/sp') === 0)) return Promise.reject(new Error('La vista delivery no modifica los datos de tienda.'));
    return fetch(ruta, { method: metodo, headers: cuerpo ? { 'content-type': 'application/json' } : {}, body: cuerpo ? JSON.stringify(cuerpo) : undefined, credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.message || 'Error ' + r.status); return j; }); });
  }

  var dlg, carpetas = [], sondeo = null;
  function msg(texto, tipo) { var m = $('#sp-msg'); m.className = 'msg ' + (tipo || ''); m.textContent = texto || ''; }

  function abrir() {
    if (!dlg) construir();
    dlg.showModal();
    cargarCarpetas();
    cargarCargadas();
    verEstado();
  }
  function construir() {
    dlg = h('dialog', { class: 'sp', 'aria-labelledby': 'sp-tit' }, [
      h('div', { class: 'sp-in' }, [
        h('div', { class: 'sp-head' }, [h('h3', { id: 'sp-tit', text: 'Procesar fotos desde SharePoint' }), h('button', { class: 'btn ghost', type: 'button', onclick: function () { dlg.close(); }, text: 'Cerrar' })]),
        h('p', { class: 'note', id: 'sp-raiz', text: 'Cargando carpetas…' }),
        h('p', { class: 'note', text: 'Marca las semanas a procesar (vienen marcadas las nuevas y la última cargada, por si llegaron fotos tarde). Se procesan una tras otra; de las semanas ya cargadas solo se leen las fotos nuevas.' }),
        h('div', { class: 'sp-sems', id: 'sp-sems' }, [h('span', { class: 'note', text: 'Cargando…' })]),
        h('div', { class: 'sp-row' }, [h('button', { class: 'btn primary', type: 'button', id: 'sp-varias', onclick: procesarVarias, text: 'Procesar semanas marcadas' }), h('span', { class: 'note', id: 'sp-cola' })]),
        h('details', {}, [h('summary', { text: 'Opciones de una semana (revisar archivos, reprocesar, redactar textos, ELIMINAR semana)' }),
        h('div', { class: 'sp-row' }, [
          h('label', { class: 'f', for: 'sp-carpeta' }, ['Semana', h('select', { id: 'sp-carpeta' })]),
          h('button', { class: 'btn', type: 'button', id: 'sp-revisar', onclick: revisar, text: 'Revisar semana' }),
          h('button', { class: 'btn primary', type: 'button', id: 'sp-procesar', onclick: function () { procesar(false); }, text: 'Procesar fotos nuevas' }),
        ]),
        h('div', { class: 'sp-row' }, [
          h('label', { class: 'chk' }, [h('input', { type: 'checkbox', id: 'sp-repro' }), 'Reprocesar toda la semana (vuelve a leer todas las fotos; las correcciones ya hechas pueden perderse)']),
          h('button', { class: 'btn ghost', type: 'button', id: 'sp-textos', onclick: function () { procesar(true); }, text: 'Solo redactar hallazgos y conclusiones' }),
        ]),
        h('div', { id: 'sp-elim-box', style: 'margin-top:12px;padding:12px;border:1px solid var(--up);border-radius:8px;background:var(--surface-2)' }, [
          h('strong', { text: '🗑 Eliminar una semana completa y volver a cargarla', style: 'color:var(--up)' }),
          h('p', { class: 'note', text: 'Borra todo lo de la semana: lecturas de precios, fotos, hallazgos y conclusiones (el informe) y las correcciones hechas. Queda un respaldo en el servidor. Luego, si lo marcas, la semana se vuelve a leer completa desde SharePoint.' }),
          h('div', { class: 'sp-row' }, [
            h('label', { class: 'f', for: 'sp-elim' }, ['Semana cargada', h('select', { id: 'sp-elim', onchange: verResumen })]),
            h('label', { class: 'chk' }, [h('input', { type: 'checkbox', id: 'sp-elim-repro', checked: true }), 'Volver a procesar desde SharePoint al terminar']),
            h('button', { class: 'btn', type: 'button', id: 'sp-elim-btn', onclick: eliminarSemana, text: 'Eliminar semana', style: 'border-color:var(--up);color:var(--up);font-weight:600' }),
          ]),
          h('div', { id: 'sp-elim-res', class: 'note' })]),
        ]),
        h('p', { id: 'sp-msg', class: 'msg' }),
        h('div', { id: 'sp-avance', hidden: true }, [h('div', { class: 'sp-prog' }, [h('span', { id: 'sp-bar' })]), h('p', { class: 'note', id: 'sp-cuenta' })]),
        h('div', { class: 'sp-log', id: 'sp-log', hidden: true }),
        h('div', { id: 'sp-rev' }),
        h('p', { class: 'note', text: 'Claude lee cada foto y registra los precios con su nivel de confianza: alta y media entran solas al análisis; baja se descarta. Todos los cálculos los hace la página. Al volver a procesar la misma carpeta, solo se leen las fotos nuevas.' }),
      ]),
    ]);
    document.body.appendChild(dlg);
  }
  function cargarCarpetas() {
    api('GET', '/api/sp/carpetas').then(function (j) {
      carpetas = j.carpetas; $('#sp-raiz').textContent = 'Carpeta raíz: ' + j.raiz;
      var s = $('#sp-carpeta');
      s.replaceChildren.apply(s, carpetas.map(function (c) {
        return h('option', { value: c.nombre, text: 'Semana del ' + c.nombre + ' · ' + c.archivos + ' fotos · ' + c.locales + ' locales' + (c.procesada ? ' · ya cargada' : ' · nueva') });
      }));
      var ult = carpetas.filter(function (c) { return c.procesada; })[0];
      var box = $('#sp-sems');
      box.replaceChildren.apply(box, carpetas.length ? carpetas.map(function (c) {
        var marcar = !c.procesada || (ult && c.nombre === ult.nombre);
        return h('label', {}, [h('input', { type: 'checkbox', value: c.nombre, checked: marcar ? true : null }), 'Semana del ' + c.nombre + ' · ' + c.archivos + ' fotos · ' + c.locales + ' locales', h('span', { class: 'badge ' + (c.procesada ? 'neutral' : 'nuevo'), text: c.procesada ? 'ya cargada' : 'nueva' })]);
      }) : [h('span', { class: 'note', text: 'No hay carpetas.' })]);
      if (!carpetas.length) msg('No hay fotos en las carpetas de los locales (últimos meses).', 'err');
      else if (j.sin_fecha && j.sin_fecha.length) msg('Carpetas de semana con nombre no reconocido (no se leen): ' + j.sin_fecha.slice(0, 8).join(' · ') + (j.sin_fecha.length > 8 ? ' …' : ''), 'err');
    }).catch(function (e) { $('#sp-raiz').textContent = ''; msg(e.message, 'err'); });
  }
  function revisar() {
    var c = $('#sp-carpeta').value; if (!c) return;
    msg('Revisando nombres de archivos…'); $('#sp-rev').replaceChildren();
    api('GET', '/api/sp/revisar?carpeta=' + encodeURIComponent(c)).then(function (r) {
      var err = r.filas.filter(function (f) { return f.error; }).length;
      var sinLocal = r.filas.filter(function (f) { return !f.error && !f.local; }).length;
      msg('Semana del ' + r.semana + ' · ' + r.locales + ' locales. ' + r.total + ' archivos: ' + r.nuevos + ' fotos nuevas, ' + (r.total - r.nuevos - err) + ' ya procesadas' + (err ? ', ' + err + ' no son fotos' : '') + (sinLocal ? ', ' + sinLocal + ' sin local reconocido (carpetas: ' + r.carpetas_sin_local.join(', ') + ')' : '') + '.', !sinLocal ? 'ok' : 'err');
      var est = function (f) { return f.error ? h('span', { class: 'badge mal', text: 'No es foto' }) : f.procesado ? h('span', { class: 'badge neutral', text: 'Procesada' }) : h('span', { class: 'badge nuevo', text: 'Nueva' }); };
      $('#sp-rev').replaceChildren(h('div', { class: 'table-box' }, [h('table', {}, [
        h('thead', {}, [h('tr', {}, ['Archivo', 'Marca', 'Local', 'Tipo', 'Estado', 'Avisos'].map(function (t) { return h('th', { text: t }); }))]),
        h('tbody', {}, r.filas.map(function (f) {
          return h('tr', {}, [h('td', { text: f.ruta }), h('td', { text: f.marca || '—' }), h('td', { text: f.local || 'Sin identificar' }), h('td', { text: f.tipo || '—' }), h('td', {}, [est(f)]), h('td', { class: 'note', text: f.error || f.avisos.join(' ') })]);
        })),
      ])]));
    }).catch(function (e) { msg(e.message, 'err'); });
  }
  function procesar(soloTextos) {
    var c = $('#sp-carpeta').value; if (!c) return;
    var repro = $('#sp-repro').checked;
    if (repro && !confirm('Se volverán a leer TODAS las fotos de ' + c + '. Las correcciones hechas en Producto y local para esta semana pueden quedar sin efecto. ¿Continuar?')) return;
    msg(soloTextos ? 'Pidiendo a Claude los borradores…' : 'Iniciando…');
    api('POST', '/api/sp/procesar', { carpeta: c, reprocesar: repro, soloTextos: soloTextos }).then(verEstado).catch(function (e) { msg(e.message, 'err'); });
  }
  function procesarVarias() {
    var cs = Array.prototype.map.call(document.querySelectorAll('#sp-sems input:checked'), function (i) { return i.value; });
    if (!cs.length) return msg('Marca al menos una semana.', 'err');
    cs.sort();
    msg('Iniciando ' + cs.length + (cs.length === 1 ? ' semana…' : ' semanas…'));
    api('POST', '/api/sp/procesar-varias', { carpetas: cs }).then(function () { setTimeout(verEstado, 800); }).catch(function (e) { msg(e.message, 'err'); });
  }
  // ---------- eliminar semana ----------
  var cargadas = [];
  var rotulo = function (s) { return s ? s : 'sin informe'; };
  function cargarCargadas() {
    api('GET', '/api/sp/semanas-cargadas').then(function (j) {
      cargadas = j.semanas || [];
      var s = $('#sp-elim'); var prev = s.value;
      s.replaceChildren.apply(s, cargadas.map(function (c) {
        return h('option', { value: c.semana, text: 'Semana del ' + c.semana + ' · ' + c.fotos + ' fotos · ' + c.locales + ' locales · ' + c.registros + ' precios' });
      }));
      if (prev && cargadas.some(function (c) { return c.semana === prev; })) s.value = prev;
      verResumen();
    }).catch(function (e) { msg(e.message, 'err'); });
  }
  function textoResumen(c) {
    var l = ['Se eliminará: ' + c.fotos + ' fotos de ' + c.locales + ' locales, ' + c.registros + ' precios leídos' + (c.descartados ? ' (+' + c.descartados + ' descartados)' : '') + ', ' + c.correcciones + ' correcciones, hallazgos (' + rotulo(c.hallazgos) + ') y conclusiones (' + rotulo(c.conclusiones) + ').'];
    var rep = Object.keys(c.replicadas_de || {});
    if (rep.length) l.push('⚠ ' + rep.map(function (s) { return c.replicadas_de[s] + ' foto(s) idénticas a la semana del ' + s; }).join(', ') + ': no se leyeron porque el mismo archivo ya estaba en esa semana. Si en SharePoint siguen siendo los mismos archivos, al reprocesar volverá a pasar.');
    var cop = Object.keys(c.copiada_en || {});
    if (cop.length) l.push('Nota: ' + cop.map(function (s) { return c.copiada_en[s] + ' foto(s) de la semana del ' + s; }).join(', ') + ' son copia de fotos de esta semana.');
    if (c.hallazgos === 'aprobado' || c.conclusiones === 'aprobado') l.push('⚠ El informe de esta semana ya estaba APROBADO; se borrará y quedará un borrador nuevo para aprobar.');
    return l;
  }
  function verResumen() {
    var c = cargadas.filter(function (x) { return x.semana === $('#sp-elim').value; })[0];
    var box = $('#sp-elim-res');
    box.replaceChildren.apply(box, c ? textoResumen(c).map(function (t) { return h('p', { text: t, style: 'margin:6px 0' }); }) : [h('p', { text: 'No hay semanas cargadas.' })]);
  }
  function eliminarSemana() {
    var sem = $('#sp-elim').value; if (!sem) return;
    var c = cargadas.filter(function (x) { return x.semana === sem; })[0];
    var repro = $('#sp-elim-repro').checked;
    var txt = prompt(textoResumen(c).join('\n\n') + '\n\n' + (repro ? 'Después se volverá a leer la semana completa desde SharePoint.\n\n' : '') + 'Para confirmar, escribe la fecha de la semana: ' + sem);
    if (txt === null) return;
    if (txt.trim() !== sem) return msg('La fecha no coincide; no se eliminó nada.', 'err');
    msg('Eliminando la semana del ' + sem + '…');
    api('POST', '/api/sp/eliminar-semana', { semana: sem, confirmacion: sem, reprocesar: repro }).then(function (j) {
      var e = j.eliminado;
      var t = 'Semana del ' + sem + ' eliminada (' + e.fotos + ' fotos, ' + e.registros + ' precios). Respaldo: ' + e.respaldo + '.';
      if (j.reproceso) t += j.reproceso.ok ? ' Volviendo a procesar desde SharePoint…' : ' No se pudo reprocesar: ' + j.reproceso.message;
      msg(t, j.reproceso && !j.reproceso.ok ? 'err' : 'ok');
      if (window.__monitor) window.__monitor.recargar();
      cargarCargadas(); cargarCarpetas(); verEstado();
    }).catch(function (e) { msg(e.message, 'err'); });
  }

  function pintar(pr, cola) {
    var corriendo = (pr && pr.estado === 'corriendo') || !!cola;
    ['#sp-procesar', '#sp-textos', '#sp-revisar', '#sp-varias', '#sp-elim-btn'].forEach(function (s) { $(s).disabled = !!corriendo; });
    $('#sp-cola').textContent = cola ? 'En cola: ' + cola.carpetas.join(', ') + (cola.hechas.length ? ' · listas: ' + cola.hechas.map(function (x) { return x.carpeta + (x.estado === 'error' ? ' (error)' : ''); }).join(', ') : '') : '';
    if (!pr) return;
    $('#sp-avance').hidden = false; $('#sp-log').hidden = false;
    var pct = pr.total ? Math.round((pr.hechos / pr.total) * 100) : (corriendo ? 5 : 100);
    $('#sp-bar').style.width = pct + '%';
    $('#sp-cuenta').textContent = (corriendo ? 'Procesando ' : pr.estado === 'error' ? 'Terminó con error · ' : 'Último proceso · ') + pr.carpeta + ': ' + pr.hechos + ' de ' + pr.total + ' fotos' + (pr.errores ? ' · ' + pr.errores + ' con error' : '') + (pr.fin ? ' · ' + new Date(pr.fin).toLocaleString('es-CL') : '') + (pr.por ? ' · ' + pr.por : '');
    var log = $('#sp-log');
    log.replaceChildren.apply(log, pr.log.slice(-60).map(function (l) { return h('div', { class: l.tipo, text: new Date(l.at).toLocaleTimeString('es-CL') + '  ' + l.msg }); }));
    log.scrollTop = log.scrollHeight;
  }
  function verEstado() {
    return api('GET', '/api/sp/estado').then(function (j) {
      if (!j.sharepoint) msg('El servidor aún no tiene configurada la conexión a SharePoint (GRAPH_* en .env).', 'err');
      else if (!j.claude) msg('El servidor aún no tiene configurada la API key de Claude.', 'err');
      var pr = j.proceso; pintar(pr, j.cola);
      clearTimeout(sondeo);
      if ((pr && pr.estado === 'corriendo') || j.cola) { sondeo = setTimeout(verEstado, 2500); if (window.__monitor) window.__monitor.recargar(); }
      else if (pr && pr.fin && Date.now() - new Date(pr.fin) < 15000) { msg(pr.estado === 'error' ? 'El proceso terminó con error. Revisa el detalle.' : 'Listo. El dashboard ya muestra la semana actualizada.', pr.estado === 'error' ? 'err' : 'ok'); if (window.__monitor) window.__monitor.recargar(); }
    }).catch(function (e) { msg(e.message, 'err'); });
  }

  // Insertar el botón cuando sepamos el rol del usuario.
  function insertar() {
    if (!window.__monitor) return;
    window.__monitor.me().then(function (me) {
      var ctl = $('.controls'); if (!ctl || $('#sp-salir')) return;
      if (me.admin) ctl.appendChild(h('button', { class: 'btn primary sp-btn', type: 'button', id: 'sp-abrir', onclick: abrir, title: 'Proceso manual (cada ~15 días): leer las fotos desde SharePoint con Claude' }, ['Procesar fotos SharePoint']));
      if (me.admin) ctl.appendChild(h('button', { class: 'btn', type: 'button', id: 'sp-usuarios', onclick: function () { location.href = '/admin'; }, title: 'Administrar quién tiene acceso' }, ['Usuarios']));
      ctl.appendChild(h('button', { class: 'btn', type: 'button', id: 'sp-delivery', onclick: toggleVista, title: window.__vistaDelivery ? 'Volver a la vista de tienda' : 'Ver la vista delivery' }, [window.__vistaDelivery ? 'Presencial' : 'Delivery']));
      ctl.appendChild(h('button', { class: 'btn', type: 'button', id: 'sp-salir', onclick: function () { location.href = '/logout'; }, title: 'Cerrar sesión (' + (me.id || '') + ')' }, ['Salir']));
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', insertar); else insertar();
})();
