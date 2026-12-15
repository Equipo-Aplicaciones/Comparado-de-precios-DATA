// Gestión de usuarios del Monitoreo de Precios.
// Uso (dentro del servidor):
//   docker compose exec app node usuarios.js agregar paula editor "Paula Catanzaro"
//   docker compose exec app node usuarios.js agregar carolina lector "Carolina Cano"
//   docker compose exec app node usuarios.js rol paula lector
//   docker compose exec app node usuarios.js eliminar paula
//   docker compose exec app node usuarios.js listar
//   docker compose exec app node usuarios.js sso nombre@tarragona.cl admin "Nombre Apellido"   ← acceso con Microsoft (sin clave)
//   docker compose exec app node usuarios.js activar|desactivar nombre@tarragona.cl
// Lo normal es administrar usuarios desde la página /admin; esta herramienta queda para emergencias.
// Rol "admin": editor + administración de usuarios. "editor": corrige lecturas, aprueba textos y usa el botón de SharePoint. "lector": solo mira.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const readline = require('node:readline');

const FILE = path.join(process.env.DATA_DIR || '/data', 'users.json');
const load = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } };
const save = (u) => { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(u, null, 2), { mode: 0o600 }); };
const ROLES = ['admin', 'editor', 'lector'];

function ask(q, hidden) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) rl._writeToOutput = (s) => { if (s.includes(q)) rl.output.write(s); };
    rl.question(q, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(a); });
  });
}

(async () => {
  const [cmd, rawName, rawRol, ...resto] = process.argv.slice(2);
  const name = String(rawName || '').trim().toLowerCase();
  const users = load();
  if (cmd === 'listar') { const n = Object.entries(users); console.log(n.length ? n.map(([k, u]) => `${k}\t${u.rol || 'lector'}\t${u.activo === false ? 'desactivado' : 'activo'}\t${u.hash ? 'clave' : 'microsoft'}\t${u.nombre || ''}`).join('\n') : '(sin usuarios)'); return; }
  if (!name || !/^[a-z0-9._@+-]{2,80}$/.test(name)) { console.log('Indica un nombre de usuario válido (letras, números, punto o guion).'); process.exit(1); }
  if (cmd === 'sso') {
    if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(name)) { console.log('Para acceso con Microsoft usa el correo: sso nombre@tarragona.cl [admin|editor|lector] [Nombre]'); process.exit(1); }
    const rol = ROLES.includes(rawRol) ? rawRol : 'lector';
    users[name] = { ...(users[name] || {}), correo: name, rol, activo: true, nombre: resto.join(' ') || (users[name] && users[name].nombre) || name, creado: (users[name] && users[name].creado) || new Date().toISOString(), creado_por: 'consola' };
    save(users); console.log(`${name} puede ingresar con Microsoft como ${rol}.`); return;
  }
  if (cmd === 'activar' || cmd === 'desactivar') {
    if (!users[name]) { console.log('El usuario no existe.'); process.exit(1); }
    users[name].activo = cmd === 'activar'; save(users); console.log(`${name} ${cmd === 'activar' ? 'activado' : 'desactivado'}.`); return;
  }
  if (cmd === 'eliminar') { delete users[name]; save(users); console.log(`Usuario ${name} eliminado.`); return; }
  if (cmd === 'rol') {
    if (!users[name] || !ROLES.includes(rawRol)) { console.log('Uso: rol <usuario> admin|editor|lector'); process.exit(1); }
    users[name].rol = rawRol; save(users); console.log(`${name} ahora es ${rawRol}.`); return;
  }
  if (cmd === 'agregar') {
    const rol = ROLES.includes(rawRol) ? rawRol : 'lector';
    const p1 = await ask(`Clave para ${name} (mínimo 10 caracteres): `, true);
    if (p1.length < 10) { console.log('La clave debe tener al menos 10 caracteres.'); process.exit(1); }
    const p2 = await ask('Repite la clave: ', true);
    if (p1 !== p2) { console.log('Las claves no coinciden.'); process.exit(1); }
    const salt = crypto.randomBytes(16);
    users[name] = { salt: salt.toString('hex'), hash: crypto.scryptSync(p1, salt, 64).toString('hex'), rol, nombre: resto.join(' ') || name, creado: new Date().toISOString() };
    save(users); console.log(`Usuario ${name} guardado como ${rol}.`); return;
  }
  console.log('Comandos: sso <correo> [admin|editor|lector] [Nombre] | agregar <usuario> [admin|editor|lector] [Nombre] (con clave) | rol <usuario> admin|editor|lector | activar|desactivar <usuario> | eliminar <usuario> | listar');
})();
