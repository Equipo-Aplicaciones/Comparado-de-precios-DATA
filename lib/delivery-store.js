// Almacén de delivery. Archivo propio (data/db-delivery.json). No lee ni escribe data/db.json.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const FILE = process.env.DELIVERY_FILE || path.join(DATA_DIR, 'db-delivery.json');

const vacio = () => ({ version: 1, collections: { semanas: {}, hallazgos: {}, conclusiones: {}, correcciones: {} }, docs: {} });

let db = null;
function load() {
  if (db) return db;
  try { db = JSON.parse(fs.readFileSync(FILE, 'utf8')); }
  catch { db = vacio(); }
  db.collections = db.collections || {};
  for (const c of ['semanas', 'hallazgos', 'conclusiones', 'correcciones']) db.collections[c] = db.collections[c] || {};
  db.docs = db.docs || {};
  return db;
}
function save() {
  const d = load();
  d.version = (d.version || 0) + 1;
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = FILE + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(d));
  fs.renameSync(tmp, FILE);
  return d.version;
}
const version = () => load().version;
const all = () => load();
function getDoc(p) {
  const d = load();
  if (p in d.docs) return d.docs[p];
  const [c, id] = p.split('/');
  return (d.collections[c] || {})[id];
}
function setDoc(p, data) {
  const d = load();
  const [c, id] = p.split('/');
  if (d.collections[c]) d.collections[c][id] = data;
  else d.docs[p] = data;
  return save();
}

module.exports = { FILE, load, save, version, all, getDoc, setDoc };
