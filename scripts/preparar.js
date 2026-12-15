// Prepara el proyecto a partir del HTML aprobado por el área de Data (original/Monitor2.html).
//
//  1. Genera public/index.html: el MISMO HTML (estilos, estructura y script principal sin cambios),
//     quitando solo el bloque <script> de datos embebidos de la versión de solo lectura y
//     agregando scripts externos: /conexion.js (datos desde el servidor), /sharepoint-boton.js (botón),
//     /filtro-mes.js (filtro Mes → Semana) y /evolucion.js (pestaña 8, Evolución mensual).
//  2. Si data/db.json no existe, crea uno con el maestro de locales y las equivalencias del HTML.
//     Las semanas de prueba del piloto (oct-2026: semanas, hallazgos, conclusiones, correcciones y fotos)
//     NO se cargan: se eliminaron el 2026-11-19 y los datos parten con lo procesado desde SharePoint.
//
// Uso:  node scripts/preparar.js [ruta-html-original] [carpeta-data]
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..');
const ARGS = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const SRC = ARGS[0] || path.join(ROOT, 'original', 'Monitor2.html');
const DATA = ARGS[1] || process.env.DATA_DIR || path.join(ROOT, 'data');
const OUT = path.join(ROOT, 'public', 'index.html');

// Desde 2026-11-26 public/index.html tiene cambios pedidos por el usuario (sin página 7 "Cómo funciona el piloto",
// pestaña Menús reordenada y visor con zoom) que NO están en original/Monitor2.html. Regenerarlo los borraría.
const SALTAR_INDEX = fs.existsSync(OUT) && !process.argv.includes('--regenerar-index');
if (SALTAR_INDEX) console.warn('public/index.html ya existe y tiene cambios posteriores al original (2026-11-26): no se regenera. Usa --regenerar-index solo si quieres perderlos.');

const html = fs.readFileSync(SRC, 'utf8');

// --- ubicar los dos <script> del archivo: [0] datos embebidos, [1] lógica del dashboard ---
const scripts = [];
const re = /<script>/g; let m;
while ((m = re.exec(html))) { const end = html.indexOf('</script>', m.index); scripts.push({ start: m.index, end: end + '</script>'.length, body: html.slice(m.index + 8, end) }); re.lastIndex = end; }
if (scripts.length !== 2) throw new Error(`Se esperaban 2 bloques <script> y hay ${scripts.length}. ¿Cambió el HTML original?`);
const [datos, logica] = scripts;
if (!datos.body.includes('var RAW=') || !datos.body.includes('window.claude=')) throw new Error('El primer <script> no es el bloque de datos esperado.');
if (!logica.body.includes("claude.use('db')")) throw new Error('El segundo <script> no es la lógica del dashboard.');

// --- 1. index.html ---
const index = html.slice(0, datos.start)
  + '<script src="/conexion.js"></script>'
  + html.slice(datos.end, logica.end)
  + '\n<script src="/sharepoint-boton.js"></script><script src="/filtro-mes.js"></script><script src="/evolucion.js"></script>'
  + html.slice(logica.end);
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
if (!SALTAR_INDEX) {
fs.writeFileSync(OUT, index);
fs.writeFileSync(path.join(ROOT, 'public', 'index.huella.json'), JSON.stringify({
  generado: new Date().toISOString(),
  origen: path.basename(SRC),
  sha_logica_original: hash(logica.body),
  sha_estilos_y_estructura: hash(html.slice(0, datos.start)),
}, null, 2) + '\n');
console.log(`public/index.html generado (${(index.length / 1024).toFixed(0)} KB). Lógica del dashboard sin cambios (huella ${hash(logica.body)}).`);
}

// --- 2. datos iniciales ---
const DB = path.join(DATA, 'db.json');
if (fs.existsSync(DB)) { console.log('data/db.json ya existe: no se tocan los datos.'); process.exit(0); }

const dec = (key) => {
  const i = datos.body.indexOf(key); if (i < 0) throw new Error('No se encontró ' + key);
  // JSON.parse sobre el objeto literal: buscar el cierre con un parser incremental simple
  let depth = 0, inStr = false, esc = false, j = i + key.length;
  for (; j < datos.body.length; j++) {
    const c = datos.body[j];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true; else if (c === '{') depth++; else if (c === '}') { depth--; if (depth === 0) break; }
  }
  return JSON.parse(datos.body.slice(i + key.length, j + 1));
};
const DOCS = dec('DOCS=');
const db = { version: 1, collections: { semanas: {}, hallazgos: {}, conclusiones: {}, correcciones: {} }, docs: DOCS };
fs.mkdirSync(DATA, { recursive: true });
fs.writeFileSync(DB, JSON.stringify(db));
console.log('data/db.json creado con el maestro de locales y las equivalencias (sin semanas de prueba del piloto).');
