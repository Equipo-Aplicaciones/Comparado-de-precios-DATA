// Usuarios del Monitoreo de Precios (data/users.json) y auditoría de cambios (data/auditoria.jsonl).
// Con SSO el id del usuario es su correo @tarragona.cl. Roles:
//   admin  → todo lo del editor + módulo de administración de usuarios
//   editor → corrige lecturas, aprueba textos y usa el botón de SharePoint
//   lector → solo mira
// Solo entran los usuarios registrados y activos (más los correos de SSO_ADMINS, que nunca quedan fuera).
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'users.json');
const AUDIT = path.join(DATA_DIR, 'auditoria.jsonl');
const ROLES = ['admin', 'editor', 'lector'];
const CORREO = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;
const adminsEnv = () => String(process.env.SSO_ADMINS || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);

function cargar() { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } }
function guardar(u) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(u, null, 2), { mode: 0o600 });
  fs.renameSync(FILE + '.tmp', FILE);
}
function auditar(por, accion, detalle) {
  const l = { at: new Date().toISOString(), por, accion, ...detalle };
  try { fs.appendFileSync(AUDIT, JSON.stringify(l) + '\n', { mode: 0o600 }); } catch {}
  console.log(`[usuarios] ${por}: ${accion} ${JSON.stringify(detalle)}`);
}
function auditoria(n = 100) {
  try { return fs.readFileSync(AUDIT, 'utf8').trim().split('\n').filter(Boolean).slice(-n).map((l) => JSON.parse(l)).reverse(); } catch { return []; }
}

// Usuario vigente (o null). Los admins de SSO_ADMINS siempre son admin y activos.
function vigente(id) {
  const u = cargar()[id];
  const envAdmin = adminsEnv().includes(id);
  if (!u && !envAdmin) return null;
  if (u && u.activo === false && !envAdmin) return null;
  return { id, nombre: (u && u.nombre) || id, rol: envAdmin ? 'admin' : ROLES.includes(u.rol) ? u.rol : 'lector', fijo: envAdmin };
}

// Al entrar con Microsoft: registra el ingreso (y crea la ficha de un admin de SSO_ADMINS la primera vez).
function ingreso(id, nombreMs) {
  const us = cargar();
  if (!us[id] && !adminsEnv().includes(id)) return null;
  if (!us[id]) { us[id] = { correo: id, nombre: nombreMs || id, rol: 'admin', activo: true, creado: new Date().toISOString(), creado_por: 'SSO_ADMINS' }; auditar('sistema', 'alta automática (SSO_ADMINS)', { usuario: id }); }
  if (nombreMs && (!us[id].nombre || us[id].nombre === id)) us[id].nombre = nombreMs;
  us[id].ultimo_ingreso = new Date().toISOString();
  guardar(us);
  return vigente(id);
}

function listar() {
  const us = cargar(); const env = adminsEnv();
  const ids = [...new Set([...Object.keys(us), ...env])];
  return ids.map((id) => {
    const u = us[id] || {};
    return { id, correo: u.correo || (id.includes('@') ? id : ''), nombre: u.nombre || id, rol: env.includes(id) ? 'admin' : u.rol || 'lector', activo: env.includes(id) || u.activo !== false, fijo: env.includes(id), ultimo_ingreso: u.ultimo_ingreso || null, creado: u.creado || null, creado_por: u.creado_por || null, con_clave: !!u.hash };
  }).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}

const error = (m) => { const e = new Error(m); e.status = 400; return e; };
function adminsActivos(us) { return new Set([...adminsEnv(), ...Object.entries(us).filter(([, u]) => u.rol === 'admin' && u.activo !== false).map(([k]) => k)]); }

function crear({ correo, nombre, rol }, por) {
  correo = String(correo || '').trim().toLowerCase(); nombre = String(nombre || '').trim().slice(0, 80); rol = String(rol || 'lector');
  if (!CORREO.test(correo)) throw error('Correo no válido.');
  const dom = String(process.env.SSO_DOMINIOS || 'tarragona.cl').split(',').map((x) => x.trim().toLowerCase());
  if (!dom.includes(correo.split('@')[1])) throw error(`Solo se permiten correos de ${dom.join(', ')}.`);
  if (!ROLES.includes(rol)) throw error('Rol no válido.');
  const us = cargar(); if (us[correo]) throw error('Ese usuario ya existe.');
  us[correo] = { correo, nombre: nombre || correo, rol, activo: true, creado: new Date().toISOString(), creado_por: por };
  guardar(us); auditar(por, 'alta', { usuario: correo, rol });
  return us[correo];
}

function actualizar(id, cambios, por) {
  if (adminsEnv().includes(id)) throw error('Este administrador está fijo en el servidor (SSO_ADMINS); no se puede cambiar desde aquí.');
  const us = cargar(); const u = us[id];
  if (!u) throw error('El usuario no existe.');
  const antes = { rol: u.rol, activo: u.activo !== false, nombre: u.nombre };
  if (cambios.rol !== undefined) { if (!ROLES.includes(cambios.rol)) throw error('Rol no válido.'); u.rol = cambios.rol; }
  if (cambios.activo !== undefined) u.activo = !!cambios.activo;
  if (cambios.nombre !== undefined) u.nombre = String(cambios.nombre).trim().slice(0, 80) || u.nombre;
  if (id === por && (u.rol !== 'admin' || u.activo === false)) throw error('No puedes quitarte el rol de administrador ni desactivarte a ti mismo.');
  if (!adminsActivos(us).size) throw error('Debe quedar al menos un administrador activo.');
  guardar(us); auditar(por, 'cambio', { usuario: id, antes, despues: { rol: u.rol, activo: u.activo !== false, nombre: u.nombre } });
  return u;
}

function eliminar(id, por) {
  if (adminsEnv().includes(id)) throw error('Este administrador está fijo en el servidor (SSO_ADMINS).');
  const us = cargar();
  if (!us[id]) throw error('El usuario no existe.');
  if (id === por) throw error('No puedes eliminarte a ti mismo.');
  delete us[id];
  if (!adminsActivos(us).size) throw error('Debe quedar al menos un administrador activo.');
  guardar(us); auditar(por, 'baja', { usuario: id });
}

module.exports = { FILE, ROLES, cargar, guardar, vigente, ingreso, listar, crear, actualizar, eliminar, auditar, auditoria };
