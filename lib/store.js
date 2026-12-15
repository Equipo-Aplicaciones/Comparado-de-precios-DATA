// Almacén de datos del dashboard: un archivo JSON (data/db.json) con las mismas colecciones y
// documentos que usaba el artifact original (semanas, hallazgos, conclusiones, correcciones,
// locales/maestro, equivalencias/kfc_tga). Escritura atómica y número de versión para que la
// página detecte cambios.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const BLOBS = path.join(DATA_DIR, 'blobs');

let db = null;
function load() {
  if (db) return db;
  try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); }
  catch { db = { version: 1, collections: {}, docs: {} }; }
  for (const c of ['semanas', 'hallazgos', 'conclusiones', 'correcciones']) db.collections[c] = db.collections[c] || {};
  db.docs = db.docs || {};
  return db;
}
function save() {
  const d = load();
  d.version = (d.version || 0) + 1;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DB_FILE + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(d));
  fs.renameSync(tmp, DB_FILE);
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
  const d = load(); const [c, id] = p.split('/');
  if (d.collections[c]) d.collections[c][id] = data; else d.docs[p] = data;
  return save();
}
function updateDoc(p, fields) {
  const cur = getDoc(p);
  if (!cur) { const e = new Error('No existe el documento'); e.code = 'not_found'; throw e; }
  return setDoc(p, { ...cur, ...fields });
}
function deleteDoc(p) {
  const d = load(); const [c, id] = p.split('/');
  if (d.collections[c]) delete d.collections[c][id]; else delete d.docs[p];
  return save();
}
function addToCollection(c, data) {
  const d = load();
  const id = (data.semana ? data.semana + '_' : '') + crypto.randomBytes(8).toString('hex');
  d.collections[c] = d.collections[c] || {};
  d.collections[c][id] = data;
  save();
  return id;
}

// Fotos: se guardan como JPEG en data/blobs/<id>.jpg y se sirven en /_blob/<id>,
// la misma ruta que usaban los datos del piloto.
function saveBlob(id, buf) { fs.mkdirSync(BLOBS, { recursive: true }); fs.writeFileSync(path.join(BLOBS, id + '.jpg'), buf); return '/_blob/' + id; }
const blobPath = (id) => (/^[0-9a-f]{32}$/.test(id) ? path.join(BLOBS, id + '.jpg') : null);

module.exports = { DATA_DIR, load, save, version, all, getDoc, setDoc, updateDoc, deleteDoc, addToCollection, saveBlob, blobPath };
