// Planilla "Equivalencias KFC vs Tarragona" (entregada por el área Comercial): define, producto contra producto,
// qué producto Tarragona se compara con cada producto KFC y el precio Tarragona vigente. Es la ÚNICA fuente de
// pares y precios Tarragona (reemplaza a "Combos Tarragona vs KFC PRESENCIAL" desde 2026-11-18).
//
// Hoja PLANILLA_HOJA (por defecto "Equivalencias"), encabezado en la primera fila:
//   ID | Sección | Producto KFC | Descripción KFC | Producto Tarragona | Descripción Tarragona |
//   Precio Tarragona ($) | SKU Tarragona | Canal Tarragona | Lámina Tarragona | Notas
// Una fila por par. Un producto KFC con varios productos Tarragona aparece en varias filas (K012-1, K012-2…);
// la página toma la primera. Filas sin producto Tarragona = producto KFC sin par (se guardan en `kfc_sin_par`
// para que Claude use el mismo nombre al leer las fotos).
// Se guarda en docs['equivalencias/kfc_tga'] con el esquema que usa el dashboard aprobado.
// `kfc_productos` (la llave con que la página 5 cruza KFC ↔ Tarragona) = el nombre KFC de la planilla + alias:
// nombres leídos en fotos que son el mismo producto (variante de escritura, o vínculo de Claude con `ref_planilla`).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const XLSX = require('./vendor/xlsx.full.min.js');
const store = require('./store');

const DIR = process.env.PLANILLA_DIR || path.join(__dirname, '..', 'planilla');
const HOJA = process.env.PLANILLA_HOJA || 'Equivalencias';
const DOC = 'equivalencias/kfc_tga';
const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
// Llave tolerante a variantes de escritura: sin tildes, mayúsculas, signos, espacios ni plural ("Bebidas Regular" = "Bebida Regular",
// "Pop Corn" = "Popcorn"). No quita paréntesis: "(solo, sin papas ni bebida)" distingue productos.
const llave = (s) => norm(s).replace(/[^a-z0-9 ]/g, ' ').split(' ').filter(Boolean).map((w) => (w.length > 3 ? w.replace(/s$/, '') : w)).join('');
const num = (v) => { const n = typeof v === 'number' ? v : Number(String(v || '').replace(/[^\d]/g, '')); return n > 0 ? Math.round(n) : null; };
const txt = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();

// La planilla más reciente del directorio que tenga la hoja HOJA (el nombre puede traer "(1)", "(2)", etc.).
function archivo() {
  const xs = [];
  for (const n of fs.existsSync(DIR) ? fs.readdirSync(DIR) : []) {
    if (!/\.xlsx$/i.test(n) || n.startsWith('~$')) continue;
    const f = path.join(DIR, n); xs.push({ ruta: f, nombre: n, mtimeMs: fs.statSync(f).mtimeMs });
  }
  xs.sort((a, b) => b.mtimeMs - a.mtimeMs);
  for (const x of xs) {
    try { if (XLSX.read(fs.readFileSync(x.ruta), { type: 'buffer', bookSheets: true }).SheetNames.includes(HOJA)) return x; } catch { /* archivo ilegible: siguiente */ }
  }
  return null;
}

function leer(ruta, hoja = HOJA) {
  const wb = XLSX.read(fs.readFileSync(ruta), { type: 'buffer' });
  const ws = wb.Sheets[hoja];
  if (!ws) throw new Error(`La planilla no tiene la hoja "${hoja}". Hojas: ${wb.SheetNames.join(', ')}`);
  const filas = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null });
  const h = filas.findIndex((r) => r.some((c) => norm(c) === 'producto kfc') && r.some((c) => norm(c) === 'producto tarragona'));
  if (h < 0) throw new Error(`No se encontró el encabezado ("Producto KFC" y "Producto Tarragona") en la hoja "${hoja}".`);
  const enc = filas[h].map(norm);
  const c = (...ns) => enc.findIndex((x) => ns.some((n) => x === n || x.startsWith(n)));
  const C = { id: c('id'), sec: c('seccion'), kfc: c('producto kfc'), kdet: c('descripcion kfc'), tga: c('producto tarragona'), tdet: c('descripcion tarragona'),
    precio: c('precio tarragona'), sku: c('sku'), canal: c('canal'), lamina: c('lamina'), notas: c('notas') };
  for (const k of ['kfc', 'tga', 'precio']) if (C[k] < 0) throw new Error(`Falta la columna "${k}" en la hoja "${hoja}".`);
  const v = (r, i) => (i >= 0 ? r[i] : null);
  const pares = []; const sinPar = []; const avisos = [];
  for (const r of filas.slice(h + 1)) {
    const kfc = txt(v(r, C.kfc)); if (!kfc) continue;
    const id = txt(v(r, C.id)); const tga = txt(v(r, C.tga)); const precio = num(v(r, C.precio));
    const base = { id, seccion: txt(v(r, C.sec)), kfc_ref: kfc, kfc_detalle: txt(v(r, C.kdet)), kfc_lamina: txt(v(r, C.sec)) };
    if (!tga) { sinPar.push(base); continue; }
    if (!precio) { avisos.push(`${id || kfc}: "${tga}" sin precio Tarragona; no se compara.`); sinPar.push(base); continue; }
    pares.push({
      ...base, tga, tga_detalle: txt(v(r, C.tdet)), tga_precio: precio, tga_precio2: null,
      sku: txt(v(r, C.sku)), canal: txt(v(r, C.canal)), tga_lamina: txt(v(r, C.lamina)), notas: txt(v(r, C.notas)),
      kfc_productos: [kfc],
    });
  }
  return { pares, sinPar, avisos };
}

// Nombres KFC leídos en las fotos (confianza alta) que son el mismo producto que uno de la planilla por escritura.
function aliasPorEscritura(pares) {
  const porLlave = new Map(); for (const p of pares) { const k = llave(p.kfc_ref); if (!porLlave.has(k)) porLlave.set(k, []); porLlave.get(k).push(p); }
  const nombres = new Set();
  for (const d of Object.values(store.all().collections.semanas || {})) for (const r of d.registros || []) if (r.marca === 'KFC' && r.producto) nombres.add(r.producto);
  let n = 0;
  for (const nombre of nombres) for (const p of porLlave.get(llave(nombre)) || []) if (!p.kfc_productos.includes(nombre)) { p.kfc_productos.push(nombre); n++; }
  return n;
}

// Carga la planilla si cambió (o si `forzar`). Devuelve un resumen o null si no hubo cambios.
function cargar({ forzar = false, log = console.log } = {}) {
  const a = archivo();
  if (!a) { log(`Planilla de equivalencias: no hay ningún .xlsx con la hoja "${HOJA}" en ${DIR}. Se mantienen las equivalencias actuales.`); return null; }
  const actual = store.getDoc(DOC) || {};
  const firma = `${a.nombre}|${Math.round(a.mtimeMs)}|${HOJA}`;
  if (!forzar && actual.firma === firma) return null;
  const { pares, sinPar, avisos } = leer(a.ruta);
  // Conservar alias ya vinculados (mismo ID; si el ID cambió, mismo producto KFC + mismo Tarragona). Los de la planilla anterior
  // ("Combos Tarragona vs KFC", sin ID) no se traspasan: los pares los define ahora el área Comercial.
  const previos = (actual.pares || []).filter((p) => p.id);
  const clave = (p) => norm(p.kfc_ref) + '|' + norm(p.tga);
  const porId = new Map(previos.map((p) => [p.id, p])); const porClave = new Map(previos.map((p) => [clave(p), p]));
  for (const p of pares) {
    const ant = (porId.get(p.id) && clave(porId.get(p.id)) === clave(p) ? porId.get(p.id) : null) || porClave.get(clave(p));
    if (ant) { for (const k of ant.kfc_productos || []) if (!p.kfc_productos.includes(k)) p.kfc_productos.push(k); if (ant.vinculos) p.vinculos = ant.vinculos; }
  }
  const nAlias = aliasPorEscritura(pares);
  const cambios = pares.filter((p) => { const x = porClave.get(clave(p)); return x && x.tga_precio !== p.tga_precio; })
    .map((p) => `${p.tga}: ${porClave.get(clave(p)).tga_precio} → ${p.tga_precio}`);
  const nuevos = previos.length ? pares.filter((p) => !porClave.has(clave(p))).map((p) => `${p.id} ${p.kfc_ref} vs ${p.tga}`) : [];
  const quitados = previos.filter((x) => !pares.some((p) => clave(p) === clave(x))).map((x) => `${x.id} ${x.kfc_ref} vs ${x.tga}`);
  const fecha = new Date(a.mtimeMs).toISOString().slice(0, 10);
  store.setDoc(DOC, {
    actualizado: fecha,
    fuente: `Equivalencias y precios Tarragona de la planilla "${a.nombre.replace(/\.xlsx$/i, '')}" del área Comercial, hoja ${HOJA} (archivo del ${fecha}).`,
    archivo: a.nombre, hoja: HOJA, firma, cargado_at: new Date().toISOString(),
    pares, kfc_sin_par: sinPar,
  });
  const resumen = { archivo: a.nombre, hoja: HOJA, pares: pares.length, productos_kfc_con_par: new Set(pares.map((p) => p.kfc_ref)).size,
    kfc_sin_par: sinPar.length, alias_por_escritura: nAlias, avisos, cambios, nuevos, quitados };
  log(`Planilla de equivalencias cargada: ${resumen.pares} pares (${resumen.productos_kfc_con_par} productos KFC con par, ${resumen.kfc_sin_par} sin par). Cambios de precio: ${cambios.length}, pares nuevos: ${nuevos.length}, quitados: ${quitados.length}.`);
  for (const x of avisos) log('Planilla de equivalencias: ' + x, 'error');
  return resumen;
}

// Vincula automáticamente nombres de producto leídos en las fotos con el producto KFC de la planilla que Claude indicó
// (`ref_planilla` = "Producto KFC" de la planilla). Solo lecturas de confianza alta y nombres sin otro vínculo.
// El precio y la diferencia los sigue calculando la página.
function vincular(registros, { semana, log = console.log } = {}) {
  const doc = store.getDoc(DOC); if (!doc || !doc.pares) return 0;
  const porRef = new Map(); for (const p of doc.pares) { const k = norm(p.kfc_ref); if (!porRef.has(k)) porRef.set(k, []); porRef.get(k).push(p); }
  const porLlave = new Map(); for (const p of doc.pares) { const k = llave(p.kfc_ref); if (!porLlave.has(k)) porLlave.set(k, []); porLlave.get(k).push(p); }
  const yaVinculado = new Set(doc.pares.flatMap((p) => p.kfc_productos || []));
  let n = 0;
  for (const r of registros) {
    if (r.marca !== 'KFC' || !r.producto || yaVinculado.has(r.producto)) continue;
    let ps = porLlave.get(llave(r.producto)); let por = 'mismo nombre (variante de escritura)';
    if (!ps && r.confianza === 'alta' && r.ref_planilla) { ps = porRef.get(norm(r.ref_planilla)); por = 'Claude (lectura de foto)'; }
    if (!ps) continue;
    for (const p of ps) {
      p.kfc_productos = [...(p.kfc_productos || []), r.producto];
      p.vinculos = [...(p.vinculos || []), { producto: r.producto, por, semana: semana || null, registro_id: r.id, at: new Date().toISOString() }];
    }
    yaVinculado.add(r.producto); n++;
    log(`Vínculo nuevo: KFC "${r.producto}" ↔ planilla ${ps[0].id} "${ps[0].kfc_ref}" (Tarragona: ${ps[0].tga}).`, 'ok');
  }
  if (n) store.setDoc(DOC, doc);
  return n;
}

module.exports = { DIR, HOJA, archivo, leer, cargar, vincular, llave };
