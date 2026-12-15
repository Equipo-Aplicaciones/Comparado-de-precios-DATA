// Conexión del dashboard con el servidor propio.
// El dashboard se escribió como artifact de claude.ai y pide sus datos con window.claude.use('db')
// y window.claude.use('user'). Este archivo entrega esas mismas interfaces usando /api/db, así el
// código aprobado del dashboard funciona sin ningún cambio.
(function () {
  'use strict';
  try { window.__vistaDelivery = sessionStorage.getItem('vista') === 'delivery'; } catch (e) { window.__vistaDelivery = false; }
  var estado = { version: null, me: null };
  var crudo = null;
  var deliveryData = null;
  var deliveryVersion = null;
  var clon = function (v) { return v == null ? v : JSON.parse(JSON.stringify(v)); };
  function vacioDelivery() {
    return { version: 0, collections: { semanas: {}, hallazgos: {}, conclusiones: {}, correcciones: {} }, docs: {} };
  }
  // La vista delivery lee solo /api/delivery. Si falla, queda vacía: no usa db.json.
  function datosVista() {
    if (window.__vistaDelivery) return deliveryData || vacioDelivery();
    return crudo;
  }
  Object.defineProperty(estado, 'data', {
    get: function () { return datosVista(); },
    set: function (v) { crudo = v; },
  });
  var subs = [];

  function api(metodo, ruta, cuerpo) {
    // La vista delivery no escribe la tienda. La carga de delivery va por /api/delivery/cargar.
    if (window.__vistaDelivery && metodo !== 'GET' && (ruta.indexOf('/api/db') === 0 || ruta.indexOf('/api/sp') === 0)) return Promise.reject(new Error('La vista delivery no modifica los datos de tienda.'));
    return fetch(ruta, { method: metodo, headers: cuerpo ? { 'content-type': 'application/json' } : {}, body: cuerpo ? JSON.stringify(cuerpo) : undefined, credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) {
        if (r.status === 401) { location.href = '/login'; throw new Error('Sesión vencida'); }
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok) { var e = new Error(j.message || 'Error'); e.code = j.code || 'error'; throw e; }
          return j;
        });
      });
  }

  // ---- precios Tarragona leídos de las fotos (fotos tarra_*) ----
  // Si el servidor está en modo "fotos", el comparativo de la página 5 usa el precio que muestran
  // las pantallas de Tarragona de la semana y del local/zona elegidos; si no hay foto, la planilla.
  var sel = function () {
    var g = function (id) { var e = document.getElementById(id); return e ? e.value : ''; };
    return { semana: g('sel-semana'), local: g('sel-local'), zona: g('sel-zona') };
  };
  function moda(a) { var c = {}, best = null, n = 0; a.forEach(function (v) { c[v] = (c[v] || 0) + 1; if (c[v] > n || (c[v] === n && v < best)) { best = v; n = c[v]; } }); return best; }
  function equivalenciasAjustadas(eq) {
    if (!eq || !estado.me || estado.me.precioTarragona !== 'fotos') return eq;
    var s = sel(); var sem = estado.data.collections.semanas[s.semana]; if (!sem || !(sem.registros_tarragona || []).length) return eq;
    var maestro = ((estado.data.docs['locales/maestro'] || {}).locales) || [];
    var zonaDe = function (l) { var m = maestro.filter(function (x) { return x.local === l; })[0]; return m ? m.zona : null; };
    var enAlcance = function (l) { return (!s.local || l === s.local) && (!s.zona || zonaDe(l) === s.zona); };
    var rep = {}; (sem.fotos_tarragona || []).forEach(function (f) { if (f.repetida_de) rep[f.local + '|' + f.foto] = 1; });
    var precios = {}, locs = {};
    sem.registros_tarragona.forEach(function (r) {
      if (r.confianza !== 'alta' || rep[r.local + '|' + r.foto] || !enAlcance(r.local)) return;
      (precios[r.producto] = precios[r.producto] || []).push(Number(r.precio)); locs[r.local] = 1;
    });
    var n = 0;
    var pares = (eq.pares || []).map(function (p) {
      var v = precios[p.tga]; if (!v || !v.length) return p;
      n++; return Object.assign({}, p, { tga_precio: moda(v), tga_precio2: null, tga_precio_planilla: p.tga_precio });
    });
    if (!n) return eq;
    var nl = Object.keys(locs).length;
    var donde = s.local ? s.local : s.zona ? 'zona ' + s.zona : nl + (nl === 1 ? ' local' : ' locales');
    return Object.assign({}, eq, { pares: pares, fuente: 'Precio Tarragona: leído de las pantallas de Tarragona fotografiadas esta semana (' + donde + ', precio más común) en ' + n + (n === 1 ? ' producto' : ' productos') + '; el resto, Precio 1 de la planilla. ' + (eq.fuente || '') });
  }
  var ultimaClaveEq = '';

  // ---- snapshots ----
  function snapCol(nombre) {
    var o = (estado.data.collections[nombre]) || {};
    return { docs: Object.keys(o).map(function (k) { return { id: k, data: function () { return clon(o[k]); } }; }) };
  }
  function snapDoc(ruta) {
    var partes = ruta.split('/');
    var v = ruta in estado.data.docs ? estado.data.docs[ruta] : ((estado.data.collections[partes[0]] || {})[partes[1]]);
    if (ruta === 'equivalencias/kfc_tga') v = equivalenciasAjustadas(v);
    return { id: partes[partes.length - 1], exists: !!v, data: function () { return clon(v); } };
  }
  function emitir(s) { try { s.ok(s.tipo === 'col' ? snapCol(s.nombre) : snapDoc(s.nombre)); } catch (e) { if (s.fail) s.fail(e); } }
  function emitirTodo() { subs.forEach(emitir); }
  function cargar() {
    return api('GET', '/api/db').then(function (j) { estado.data = j; estado.version = j.version; if (!window.__vistaDelivery) emitirTodo(); });
  }
  function cargarDelivery() {
    return api('GET', '/api/delivery').then(function (j) {
      deliveryData = j; deliveryVersion = j.version; if (window.__vistaDelivery) emitirTodo();
    }).catch(function () { deliveryData = vacioDelivery(); deliveryVersion = 0; if (window.__vistaDelivery) emitirTodo(); });
  }
  var listo = Promise.all([api('GET', '/api/me').then(function (m) { estado.me = m; }), cargar(), cargarDelivery()]);

  // Cambios hechos por otros usuarios o por el proceso de SharePoint. En delivery se mira solo su archivo.
  setInterval(function () {
    if (document.hidden) return;
    if (window.__vistaDelivery) { api('GET', '/api/delivery/version').then(function (j) { if (j.version !== deliveryVersion) cargarDelivery(); }).catch(function () {}); return; }
    if (!crudo) return;
    api('GET', '/api/db/version').then(function (j) { if (j.version !== estado.version) cargar(); }).catch(function () {});
  }, 15000);
  // Si cambia la semana, el local o la zona, recalcular el precio Tarragona de la página 5.
  setInterval(function () {
    if (!estado.data || !estado.me || estado.me.precioTarragona !== 'fotos') return;
    var s = sel(); var k = s.semana + '|' + s.local + '|' + s.zona;
    if (k === ultimaClaveEq) return; ultimaClaveEq = k;
    subs.filter(function (x) { return x.nombre === 'equivalencias/kfc_tga'; }).forEach(emitir);
  }, 500);

  function suscribir(tipo, nombre, ok, fail) {
    var s = { tipo: tipo, nombre: nombre, ok: ok, fail: fail };
    subs.push(s);
    listo.then(function () { emitir(s); }, function (e) { if (fail) fail(e); });
    return function () { subs = subs.filter(function (x) { return x !== s; }); };
  }
  var trasEscribir = function (j) { return cargar().then(function () { return j; }); };

  var db = {
    collection: function (nombre) {
      return {
        onSnapshot: function (ok, fail) { return suscribir('col', nombre, ok, fail); },
        add: function (data) { return api('POST', '/api/db/collection', { name: nombre, data: data }).then(trasEscribir).then(function (j) { return { id: j.id }; }); },
        doc: function (id) { return db.doc(nombre + '/' + id); },
      };
    },
    doc: function (ruta) {
      return {
        onSnapshot: function (ok, fail) { return suscribir('doc', ruta, ok, fail); },
        set: function (data) { return api('PUT', '/api/db/doc', { path: ruta, data: data }).then(trasEscribir); },
        update: function (data) { return api('PATCH', '/api/db/doc', { path: ruta, data: data }).then(trasEscribir); },
        delete: function () { return api('DELETE', '/api/db/doc', { path: ruta }).then(trasEscribir); },
      };
    },
  };
  var user = {
    id: function () { return listo.then(function () { return estado.me.id; }); },
    can: function () { return listo.then(function () { return !!estado.me.editor; }); },
    profiles: function (ids) { return listo.then(function () { var o = {}; (ids || []).forEach(function (i) { if (estado.me.perfiles[i]) o[i] = estado.me.perfiles[i]; }); return o; }); },
  };
  window.claude = { use: function (n) { return Promise.resolve(n === 'db' ? db : n === 'user' ? user : null); } };
  window.__monitor = {
    estado: estado, recargar: function () { return window.__vistaDelivery ? cargarDelivery() : cargar(); },
    reemitir: function () { if (window.__vistaDelivery) { if (deliveryData) emitirTodo(); else cargarDelivery(); return; } if (crudo) emitirTodo(); },
    me: function () { return listo.then(function () { return estado.me; }); },
  };
})();
