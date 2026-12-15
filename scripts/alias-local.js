// Asocia el nombre de una carpeta de local en SharePoint con un local del maestro, cuando la carpeta
// no se llama igual que en el maestro. Se guarda en data/alias-locales.json (lo lee cada proceso; no hay que reiniciar).
//   docker compose exec app node scripts/alias-local.js "Lider Pte Alto" "Lider Puente Alto"   (nombre o IDK del local)
//   docker compose exec app node scripts/alias-local.js --listar
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const store = require('../lib/store');
const { slug } = require('../lib/nombres');
const ARCH = path.join(store.DATA_DIR, 'alias-locales.json');
const [a, b] = process.argv.slice(2);
const locs = ((store.getDoc('locales/maestro') || {}).locales) || [];
let alias = {}; try { alias = JSON.parse(fs.readFileSync(ARCH, 'utf8')); } catch {}
if (!a || a === '--listar') {
  for (const l of locs) { const extra = [...(l.carpetas || []), ...Object.keys(alias).filter((k) => alias[k] === l.local)]; console.log(`${l.idk || ''}\t${l.local}${extra.length ? '\t← ' + extra.join(' · ') : ''}`); }
  process.exit(0);
}
const l = locs.find((x) => slug(x.local) === slug(b) || slug(x.idk) === slug(b));
if (!l) { console.error(`No existe el local "${b}" en el maestro. Usa --listar.`); process.exit(1); }
alias[a] = l.local;
fs.writeFileSync(ARCH, JSON.stringify(alias, null, 1));
console.log(`Listo: la carpeta "${a}" se asigna a ${l.local}.`);
