// Monitoreo de Precios de la Competencia — servidor.
// Sirve el dashboard aprobado (public/index.html), guarda sus datos (data/db.json),
// y procesa las fotos de SharePoint con Claude cuando un administrador aprieta el botón (a demanda, sin tarea automática).
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const store = require('./lib/store');
const sp = require('./lib/sharepoint');
const lector = require('./lib/lector');
const proc = require('./lib/procesar');
const { semanaDeCarpeta } = require('./lib/nombres');

const PORT = Number(process.env.PORT || 3100);
const SECRET = process.env.SESSION_SECRET || '';
const USERS_FILE = path.join(store.DATA_DIR, 'users.json');
const PUBLIC = path.join(__dirname, 'public');
const SESSION_HOURS = 12;
// De dónde sale el precio Tarragona en la página 5: "planilla" (como fue aprobado) o "fotos" (pantallas tarra_*, con la planilla de respaldo).
const PRECIO_TARRAGONA = process.env.PRECIO_TARRAGONA === 'fotos' ? 'fotos' : 'planilla';

if (!SECRET || SECRET.length < 32) { console.error('Falta SESSION_SECRET (mínimo 32 caracteres) en .env'); process.exit(1); }
if (!lector.configurado()) console.warn('Aviso: falta ANTHROPIC_API_KEY. El dashboard funciona, pero no se pueden leer fotos.');
if (!sp.configurado()) console.warn('Aviso: faltan GRAPH_TENANT_ID / GRAPH_CLIENT_ID / GRAPH_CLIENT_SECRET. El botón de SharePoint no funcionará.');
store.load();
const deliveryStore = require('./lib/delivery-store');
const { cargarSemana, cargarTarragona, cargarKfc } = require('./lib/delivery');
const { decidir } = require('./lib/cruce-delivery');
// Copia inicial del maestro. Después GET /api/delivery no vuelve a leer db.json.
if (!deliveryStore.getDoc('locales/maestro')) {
  const maestro = store.getDoc('locales/maestro');
  if (maestro) deliveryStore.setDoc('locales/maestro', JSON.parse(JSON.stringify(maestro)));
}
const planilla = require('./lib/planilla');
// Planilla de combos (precios Tarragona y pares producto vs producto): al partir y cada 10 minutos si cambió el archivo.
const recargarPlanilla = () => { try { planilla.cargar(); } catch (e) { console.error('[planilla]', e.message); } };
recargarPlanilla(); setInterval(recargarPlanilla, 10 * 60e3).unref();

// ---------- usuarios y sesión ----------
// Ingreso con Microsoft 365 (SSO). Solo entran usuarios registrados en el módulo de administración (/admin)
// o listados en SSO_ADMINS. El ingreso con usuario y clave queda apagado salvo LOGIN_CLAVE=1.
const USR = require('./lib/usuarios');
const SSO = require('./lib/sso');
const ssoCfg = SSO.config();
const LOGIN_CLAVE = process.env.LOGIN_CLAVE ? process.env.LOGIN_CLAVE === '1' : !ssoCfg.activo;
if (ssoCfg.activo) console.log(`Ingreso con Microsoft activo (${ssoCfg.redirectUri}). Ingreso con clave: ${LOGIN_CLAVE ? 'sí' : 'no'}.`);
else console.warn('Aviso: ingreso con Microsoft desactivado (falta BASE_URL o las credenciales de Entra). Solo funciona usuario y clave.');
if (ssoCfg.activo && !ssoCfg.admins.length) console.warn('Aviso: SSO_ADMINS está vacío; nadie podrá administrar usuarios hasta que se defina.');
const loadUsers = () => USR.cargar();
function verify(user, pass) {
  const u = loadUsers()[user]; if (!u || !u.hash || u.activo === false) { crypto.scryptSync(pass, 'x'.repeat(16), 64); return false; }
  return crypto.timingSafeEqual(crypto.scryptSync(pass, Buffer.from(u.salt, 'hex'), 64), Buffer.from(u.hash, 'hex'));
}
const sign = (v) => crypto.createHmac('sha256', SECRET).update(v).digest('base64url');
const makeToken = (user) => { const v = Buffer.from(JSON.stringify({ u: user, e: Date.now() + SESSION_HOURS * 3600e3 })).toString('base64url'); return v + '.' + sign(v); };
function readToken(req) {
  const m = /(?:^|;\s*)msess=([^;]+)/.exec(req.headers.cookie || ''); if (!m) return null;
  const [v, s] = m[1].split('.'); if (!v || !s) return null;
  const good = sign(v); if (s.length !== good.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(good))) return null;
  try {
    const d = JSON.parse(Buffer.from(v, 'base64url').toString()); if (d.e < Date.now()) return null;
    const u = USR.vigente(d.u); if (!u) return null; // usuario eliminado o desactivado: sale de inmediato
    return { id: u.id, nombre: u.nombre, rol: u.rol, editor: u.rol === 'editor' || u.rol === 'admin', admin: u.rol === 'admin' };
  } catch { return null; }
}
const cookie = (val, maxAge) => `msess=${val}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
const cookieEstado = (val, maxAge) => `mstate=${val}; Path=/auth/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
// Protección CSRF simple para escrituras: si el navegador manda Origin, debe ser este mismo sitio.
function origenAjeno(req) {
  const o = req.headers.origin; if (!o) return false;
  try { return new URL(o).host !== String(req.headers['x-forwarded-host'] || req.headers.host || ''); } catch { return true; }
}
const loginTries = new Map();
function tooManyLogins(ip) { const now = Date.now(); const a = (loginTries.get(ip) || []).filter((t) => now - t < 10 * 60e3); a.push(now); loginTries.set(ip, a); return a.length > 10; }

// ---------- utilidades ----------
function send(res, code, body, type = 'application/json; charset=utf-8', extra = {}) {
  res.writeHead(code, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', ...extra });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function readBody(req, max = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > max) { reject(Object.assign(new Error('too_large'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
const readJson = async (req) => { try { return JSON.parse(await readBody(req)); } catch { return null; } };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
function serveFile(res, file) { fs.readFile(path.join(PUBLIC, file), (e, b) => (e ? send(res, 404, 'No encontrado', 'text/plain') : send(res, 200, b, TYPES[path.extname(file)] || 'application/octet-stream', { 'Cache-Control': 'no-cache' }))); }
const clientIp = (req) => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
const sinPermiso = (res) => send(res, 403, { code: 'invalid_argument', message: 'Se necesita rol de editor.' });

// Escrituras que la página puede hacer (las mismas que hacía en claude.ai).
const DOC_ESCRIBIBLE = /^(hallazgos|conclusiones)\/\d{4}-\d{2}-\d{2}$/;
const COL_AGREGABLE = new Set(['correcciones']);

// Sin ejecución automática desde 2026-11-26: un administrador procesa a demanda (cada ~15 días) desde el botón.
if (process.env.AUTO_PROCESAR) console.warn('Aviso: AUTO_PROCESAR ya no se usa (el proceso es manual, solo administradores).');

// ---------- rutas ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  try {
    if (req.method === 'GET' && p === '/health') return send(res, 200, { ok: true });
    if (req.method === 'GET' && p === '/login') return serveFile(res, 'login.html');
    if (req.method === 'GET' && p === '/auth/opciones') return send(res, 200, { microsoft: ssoCfg.activo, clave: LOGIN_CLAVE }, undefined, { 'Cache-Control': 'no-store' });
    if (req.method === 'POST' && p === '/login') {
      if (!LOGIN_CLAVE) return send(res, 302, '', 'text/plain', { Location: '/login' });
      if (tooManyLogins(clientIp(req))) return send(res, 429, 'Demasiados intentos. Espera 10 minutos.', 'text/plain; charset=utf-8');
      const f = new URLSearchParams(await readBody(req)); const u = String(f.get('usuario') || '').trim().toLowerCase(); const pw = String(f.get('clave') || '');
      if (!u || !pw || !verify(u, pw)) return send(res, 302, '', 'text/plain', { Location: '/login?error=clave' });
      USR.auditar(u, 'ingreso', { via: 'clave', ip: clientIp(req) });
      return send(res, 302, '', 'text/plain', { Location: '/', 'Set-Cookie': cookie(makeToken(u), SESSION_HOURS * 3600) });
    }
    if (req.method === 'GET' && p === '/auth/microsoft') {
      if (!ssoCfg.activo) return send(res, 302, '', 'text/plain', { Location: '/login' });
      const { state, url: destino } = SSO.iniciar(ssoCfg);
      return send(res, 302, '', 'text/plain', { Location: destino, 'Set-Cookie': cookieEstado(state, 600), 'Cache-Control': 'no-store' });
    }
    if (req.method === 'GET' && p === '/auth/callback') {
      if (!ssoCfg.activo) return send(res, 302, '', 'text/plain', { Location: '/login' });
      const m = /(?:^|;\s*)mstate=([^;]+)/.exec(req.headers.cookie || '');
      const q = url.searchParams;
      const r = await SSO.terminar(ssoCfg, { state: q.get('state'), code: q.get('code'), cookieState: m && m[1], error: q.get('error'), errorDescription: q.get('error_description') });
      const limpiar = cookieEstado('', 0);
      if (!r.ok) { console.warn(`[sso] ingreso rechazado: ${r.error} ${r.detalle || ''}`); return send(res, 302, '', 'text/plain', { Location: `/login?error=${r.error}`, 'Set-Cookie': limpiar }); }
      const u = USR.ingreso(r.correo, r.nombre);
      if (!u) { USR.auditar(r.correo, 'ingreso rechazado', { motivo: 'no registrado o desactivado', ip: clientIp(req) }); return send(res, 302, '', 'text/plain', { Location: '/login?error=no_autorizado', 'Set-Cookie': limpiar }); }
      USR.auditar(r.correo, 'ingreso', { via: 'microsoft', ip: clientIp(req) });
      res.setHeader('Set-Cookie', [limpiar, cookie(makeToken(r.correo), SESSION_HOURS * 3600)]);
      return send(res, 302, '', 'text/plain', { Location: '/' });
    }
    if (p === '/logout') return send(res, 302, '', 'text/plain', { Location: ssoCfg.activo ? SSO.urlSalida(ssoCfg) : '/login', 'Set-Cookie': cookie('', 0) });

    const me = readToken(req);
    if (!me) return p.startsWith('/api/') ? send(res, 401, { code: 'session_expired', message: 'Sesión vencida' }) : send(res, 302, '', 'text/plain', { Location: '/login' });
    if (p.startsWith('/api/') && req.method !== 'GET' && origenAjeno(req)) return send(res, 403, { code: 'origen', message: 'Origen no permitido.' });

    // administración de usuarios (solo admin)
    if (req.method === 'GET' && p === '/admin') return me.admin ? serveFile(res, 'admin.html') : send(res, 302, '', 'text/plain', { Location: '/' });
    if (p === '/api/admin/usuarios') {
      if (!me.admin) return send(res, 403, { code: 'invalid_argument', message: 'Se necesita rol de administrador.' });
      if (req.method === 'GET') return send(res, 200, { yo: me.id, roles: USR.ROLES, usuarios: USR.listar(), auditoria: USR.auditoria(100) }, undefined, { 'Cache-Control': 'no-store' });
      const b = (await readJson(req)) || {};
      try {
        if (req.method === 'POST') USR.crear(b, me.id);
        else if (req.method === 'PATCH') USR.actualizar(String(b.id || ''), { rol: b.rol, activo: b.activo, nombre: b.nombre }, me.id);
        else if (req.method === 'DELETE') USR.eliminar(String(b.id || ''), me.id);
        else return send(res, 405, { code: 'metodo', message: 'Método no permitido.' });
      } catch (e) { return send(res, e.status || 400, { code: 'invalid_argument', message: e.message }); }
      return send(res, 200, { ok: true, usuarios: USR.listar() });
    }

    // página y scripts
    if (req.method === 'GET' && (p === '/' || p === '/index.html')) return serveFile(res, 'index.html');
    if (req.method === 'GET' && (p === '/conexion.js' || p === '/sharepoint-boton.js' || p === '/filtro-mes.js' || p === '/evolucion.js' || p === '/exportar.js')) return serveFile(res, p.slice(1));
    // SheetJS para la descarga a Excel desde el navegador (public/exportar.js la carga solo al primer clic).
    if (req.method === 'GET' && p === '/vendor/xlsx.full.min.js') return fs.readFile(path.join(__dirname, 'lib', 'vendor', 'xlsx.full.min.js'), (e, b) => (e ? send(res, 404, 'No encontrado', 'text/plain') : send(res, 200, b, 'text/javascript; charset=utf-8', { 'Cache-Control': 'public, max-age=86400' })));
    if (req.method === 'GET' && p.startsWith('/_blob/')) {
      const f = store.blobPath(p.slice(7)); if (!f) return send(res, 404, 'No encontrado', 'text/plain');
      return fs.readFile(f, (e, b) => (e ? send(res, 404, 'No encontrado', 'text/plain') : send(res, 200, b, 'image/jpeg', { 'Cache-Control': 'private, max-age=31536000, immutable' })));
    }

    // sesión y perfiles
    if (req.method === 'GET' && p === '/api/me') {
      const perfiles = Object.fromEntries(Object.entries(loadUsers()).map(([k, u]) => [k, { name: u.nombre || k }]));
      return send(res, 200, { id: me.id, nombre: me.nombre, editor: me.editor, admin: me.admin, rol: me.rol, perfiles, sharepoint: sp.configurado(), claude: lector.configurado(), precioTarragona: PRECIO_TARRAGONA });
    }

    // delivery: archivo propio. No lee ni escribe data/db.json.
    if (req.method === 'GET' && p === '/api/delivery/version') return send(res, 200, { version: deliveryStore.version() }, undefined, { 'Cache-Control': 'no-store' });
    if (req.method === 'GET' && p === '/api/delivery') { const d = deliveryStore.all(); return send(res, 200, { version: d.version, collections: d.collections, docs: d.docs }, undefined, { 'Cache-Control': 'no-store' }); }
    if (req.method === 'POST' && p === '/api/delivery/cargar') {
      if (!me.admin) return send(res, 403, { code: 'invalid_argument', message: 'Se necesita rol de administrador.' });
      try { return send(res, 200, { ok: true, ...cargarSemana(await readJson(req)) }); }
      catch (e) { return send(res, e.status || 400, { code: 'invalid_argument', message: e.message }); }
    }
    if (req.method === 'POST' && p === '/api/delivery/tarragona') {
      if (!me.admin) return send(res, 403, { code: 'invalid_argument', message: 'Se necesita rol de administrador.' });
      try { return send(res, 200, { ok: true, ...cargarTarragona(await readJson(req)) }); }
      catch (e) { return send(res, e.status || 400, { code: 'invalid_argument', message: e.message }); }
    }
    if (req.method === 'POST' && p === '/api/delivery/kfc') {
      if (!me.admin) return send(res, 403, { code: 'invalid_argument', message: 'Se necesita rol de administrador.' });
      try { return send(res, 200, { ok: true, ...cargarKfc(await readJson(req)) }); }
      catch (e) { return send(res, e.status || 400, { code: 'invalid_argument', message: e.message }); }
    }
    if (req.method === 'POST' && p === '/api/delivery/par') {
      if (!me.admin) return send(res, 403, { code: 'invalid_argument', message: 'Se necesita rol de administrador.' });
      try { const b = await readJson(req); return send(res, 200, { ok: true, ...decidir(b && b.id, b && b.estado) }); }
      catch (e) { return send(res, e.status || 400, { code: 'invalid_argument', message: e.message }); }
    }

    // datos del dashboard
    if (req.method === 'GET' && p === '/api/db/version') return send(res, 200, { version: store.version() }, undefined, { 'Cache-Control': 'no-store' });
    if (req.method === 'GET' && p === '/api/db') { const d = store.all(); return send(res, 200, { version: d.version, collections: d.collections, docs: d.docs }, undefined, { 'Cache-Control': 'no-store' }); }
    if (p === '/api/db/doc' && ['PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      if (!me.editor) return sinPermiso(res);
      const b = await readJson(req); if (!b || !DOC_ESCRIBIBLE.test(String(b.path))) return send(res, 400, { code: 'invalid_argument', message: 'Ruta no permitida.' });
      let v;
      if (req.method === 'PUT') v = store.setDoc(b.path, b.data || {});
      else if (req.method === 'PATCH') v = store.updateDoc(b.path, b.data || {});
      else v = store.deleteDoc(b.path);
      console.log(`[db] ${me.id} ${req.method} ${b.path}`);
      return send(res, 200, { ok: true, version: v });
    }
    if (req.method === 'POST' && p === '/api/db/collection') {
      if (!me.editor) return sinPermiso(res);
      const b = await readJson(req); if (!b || !COL_AGREGABLE.has(b.name) || !b.data) return send(res, 400, { code: 'invalid_argument', message: 'Colección no permitida.' });
      const id = store.addToCollection(b.name, b.data);
      console.log(`[db] ${me.id} agrega ${b.name}/${id}`);
      return send(res, 200, { ok: true, id, version: store.version() });
    }

    // Historial de procesos (para el panel ejecutivo; cualquier usuario con sesión)
    if (req.method === 'GET' && p === '/api/procesos') return send(res, 200, { procesos: proc.historial(60), actual: proc.estadoCorto() }, undefined, { 'Cache-Control': 'no-store' });

    // SharePoint + Claude (solo administradores, a demanda)
    if (p.startsWith('/api/sp/')) {
      if (!me.admin) return send(res, 403, { code: 'invalid_argument', message: 'Solo un administrador puede procesar fotos.' });
      if (req.method === 'GET' && p === '/api/sp/estado') return send(res, 200, { proceso: proc.estado(), cola: proc.cola(), sharepoint: sp.configurado(), claude: lector.configurado(), modelo: lector.MODEL }, undefined, { 'Cache-Control': 'no-store' });
      // Eliminar una semana completa (lecturas, fotos, informe y correcciones) y, si se pide, volver a procesarla.
      if (req.method === 'GET' && p === '/api/sp/semanas-cargadas') return send(res, 200, { semanas: proc.semanasCargadas() }, undefined, { 'Cache-Control': 'no-store' });
      if (req.method === 'POST' && p === '/api/sp/eliminar-semana') {
        const b = (await readJson(req)) || {};
        const semana = String(b.semana || '');
        if (b.confirmacion !== semana) return send(res, 400, { code: 'invalid_argument', message: 'Falta confirmar la semana a eliminar.' });
        let r;
        try { r = proc.eliminarSemana(semana, me.nombre || me.id); } catch (e) { return send(res, e.code === 'ocupado' ? 409 : e.code === 'not_found' ? 404 : 400, { code: e.code || 'error', message: e.message }); }
        USR.auditar(me.id, 'eliminó semana', { semana, fotos: r.fotos, registros: r.registros, correcciones: r.correcciones, hallazgos: r.hallazgos, conclusiones: r.conclusiones, respaldo: r.respaldo });
        let reproceso = null;
        if (b.reprocesar) {
          if (!sp.configurado() || !lector.configurado()) reproceso = { ok: false, message: 'Semana eliminada, pero falta configurar SharePoint o Claude para volver a procesarla.' };
          else try { const j = await proc.procesar({ carpeta: semana, por: me.nombre }); reproceso = { ok: true, id: j.id }; console.log(`[proceso] reproceso tras eliminar ${semana}, por ${me.id}`); } catch (e) { reproceso = { ok: false, message: e.message }; }
        }
        return send(res, 200, { ok: true, eliminado: r, reproceso });
      }
      if (!sp.configurado()) return send(res, 503, { code: 'sin_sharepoint', message: 'Falta configurar la conexión a SharePoint en el servidor (.env).' });
      if (req.method === 'GET' && p === '/api/sp/carpetas') {
        const cs = await sp.carpetasSemana();
        const S = store.all().collections.semanas;
        return send(res, 200, { raiz: `${sp.cfg.site}/${sp.cfg.folder}/<Local>/<Año>/<Mes>/<Semana>`, sin_fecha: cs.sinFecha || [], carpetas: cs.map((c) => { const s = semanaDeCarpeta(c.nombre); return { ...c, semana: s, procesada: !!(s && S[s]) }; }).sort((a, b) => String(b.semana).localeCompare(String(a.semana))) });
      }
      if (req.method === 'POST' && p === '/api/sp/planilla') {
        try { const r = planilla.cargar({ forzar: true }); return send(res, 200, { ok: true, ...r }); } catch (e) { return send(res, 400, { code: 'planilla', message: e.message }); }
      }
      if (req.method === 'GET' && p === '/api/sp/revisar') return send(res, 200, await proc.revisar(String(url.searchParams.get('carpeta') || '')));
      if (req.method === 'POST' && p === '/api/sp/procesar-varias') {
        const b = (await readJson(req)) || {};
        const carpetas = Array.isArray(b.carpetas) ? b.carpetas.map(String).filter(Boolean).slice(0, 12) : [];
        if (!carpetas.length) return send(res, 400, { code: 'invalid_argument', message: 'Elige al menos una semana.' });
        try {
          proc.procesarVarias({ carpetas, por: me.nombre });
          console.log(`[proceso] cola iniciada por ${me.id}: ${carpetas.join(', ')}`);
          return send(res, 202, { ok: true, carpetas });
        } catch (e) { return send(res, e.code === 'ocupado' ? 409 : 400, { code: e.code || 'error', message: e.message }); }
      }
      if (req.method === 'POST' && p === '/api/sp/procesar') {
        const b = (await readJson(req)) || {};
        try {
          const j = await proc.procesar({ carpeta: String(b.carpeta || ''), reprocesar: !!b.reprocesar, soloTextos: !!b.soloTextos, por: me.nombre });
          console.log(`[proceso] iniciado por ${me.id}: ${b.carpeta}${b.reprocesar ? ' (reproceso completo)' : ''}${b.soloTextos ? ' (solo textos)' : ''}`);
          return send(res, 202, { ok: true, id: j.id });
        } catch (e) { return send(res, e.code === 'ocupado' ? 409 : 400, { code: e.code || 'error', message: e.message }); }
      }
    }
    return send(res, 404, { code: 'not_found', message: 'No encontrado' });
  } catch (e) {
    console.error(`[error] ${req.method} ${p}:`, e.message);
    if (!res.headersSent) send(res, e.status || 500, { code: 'error', message: e.status === 413 ? 'Solicitud demasiado grande.' : e.message || 'Error interno' });
  }
});
server.listen(PORT, () => {
  console.log(`Monitoreo de Precios escuchando en el puerto ${PORT}`);
  // Si quedó un lote de fotos enviado a Claude antes de un reinicio, se retoma.
  try { if (proc.reanudar()) console.log('[proceso] Se retomó un lote de fotos pendiente.'); } catch (e) { console.error('[proceso] No se pudo retomar el lote pendiente:', e.message); }
});
