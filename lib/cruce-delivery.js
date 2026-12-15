// Pares durables de delivery: primero el nombre, después las piezas de la descripción.
// La relación queda en equivalencias/delivery. El precio de cada semana va en precios_tarragona.
'use strict';
const delivery = require('./delivery-store');

const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/empandas/g, 'empanadas').replace(/empanda/g, 'empanada').replace(/pepenillos/g, 'pepinillos')
  .replace(/\bregula\b/g, 'regular');
const limpio = (s) => fold(s).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

const TIPOS = [
  ['empanada', /\bempanadas?\b/],
  ['aros', /\baros?(?: de cebolla)?\b/],
  ['papa', /\bpapas?(?: fritas?)?\b/],
  ['bebida', /\b(?:bebidas?|gaseosas?|coca colas?|sprite|fanta|pepsi|7up)\b/],
  ['alita', /\balitas?\b/],
  ['nugget', /\b(?:nuggets?|pop ?corns?)\b/],
  ['pure', /\bpures?\b/],
  ['twister', /\btwisters?\b/],
  ['fajita', /\bfajitas?\b/],
  ['sandwich', /\b(?:sandwiches|sandwich|chicken fillets?|fillets?|crispy bbq)\b/],
  ['strips', /\b(?:chicken strips|strips|strip|filetillos|filetillo|filetes|filete)\b/],
];
const NUMW = { un: 1, una: 1, dos: 2, tres: 3, cuatro: 4, dupla: 2, duo: 2, trio: 3 };
const VAR = ['doom', 'italiano', 'italiana', 'bbq', 'gringou', 'idols', 'cheddar', 'bacon', 'clasico', 'clasica', 'crack', 'kentucky', 'popcorn', 'picante', 'honey', 'original', 'crispy'];
const STOP = new Set('combo box promo dupla trio duo big mega super full nuevo nueva coca cola zero de con y la el los las por solo para un una en al a del meal app delivery plus dfd'.split(' '));
const CANALES = ['pedidosya', 'uber', 'rappi', 'web'];

function piezas(desc) {
  let t = fold(desc).replace(/\([^)]*\)/g, ' ').replace(/\+/g, ',');
  const acc = {};
  for (const raw of t.split(',')) {
    const p = limpio(raw);
    if (!p) continue;
    const m = p.match(/^(?:(\d+)|un|una|dos|tres|cuatro|dupla|duo|trio)\b\s*(.*)$/);
    let n, resto;
    if (m) { n = m[1] ? Number(m[1]) : NUMW[p.split(' ')[0]]; resto = m[2]; }
    else {
      const mx = p.match(/\bx\s*(\d+)\b/) || p.match(/\b(\d+)\b/);
      n = mx && Number(mx[1]) <= 40 ? Number(mx[1]) : 1;
      resto = p;
    }
    const tipo = (TIPOS.find(([, rx]) => rx.test(resto)) || [])[0];
    if (!tipo) continue;
    acc[tipo] = (acc[tipo] || 0) + n;
  }
  return Object.keys(acc).sort().map((k) => [k, acc[k]]);
}
function firma(pz) { return JSON.stringify(pz); }
function variantes(nombre, desc) {
  const t = limpio(nombre + ' ' + fold(desc || '').replace(/\([^)]*\)/g, ' '));
  const out = [];
  for (const v of VAR) {
    if (!new RegExp('\\b' + v + '\\b').test(t)) continue;
    const x = v === 'italiana' ? 'italiano' : v === 'clasica' ? 'clasico' : v;
    if (!out.includes(x)) out.push(x);
  }
  return out;
}
function tokens(nombre) {
  const t = new Set();
  for (let w of limpio(nombre).split(' ')) {
    if (STOP.has(w) || w.length < 3 || /^\d+$/.test(w)) continue;
    if (w === 'papas') w = 'papa';
    if (w === 'filetillos' || w === 'filetillo' || w === 'strips' || w === 'strip') w = 'strips';
    if (w === 'sandwiches' || w === 'sandwich' || w === 'fillet' || w === 'fillets') w = 'sandwich';
    t.add(w);
  }
  return t;
}
function jacc(a, b) {
  if (!a.size || !b.size) return 0;
  let i = 0; for (const x of a) if (b.has(x)) i++;
  return i / (a.size + b.size - i);
}
function moda(arr) {
  const c = new Map(); let best = null, n = 0;
  for (const v of arr) { c.set(v, (c.get(v) || 0) + 1); if (c.get(v) > n || (c.get(v) === n && v < best)) { best = v; n = c.get(v); } }
  return best;
}

function agrupar(registros, marca) {
  const g = new Map();
  for (const r of registros) {
    if (r.marca !== marca || !r.producto) continue;
    const key = limpio(r.producto);
    if (!g.has(key)) g.set(key, { key, nombres: new Set(), desc: '', piezas: [], canales: {}, seccion: r.seccion || '' });
    const o = g.get(key);
    o.nombres.add(r.producto);
    (o.canales[r.canal] = o.canales[r.canal] || []).push(Number(r.precio));
    const pz = piezas(r.descripcion);
    if (pz.length > o.piezas.length) { o.piezas = pz; o.desc = r.descripcion || ''; o.var = variantes(r.producto, r.descripcion); }
    if (!o.tok) o.tok = tokens(r.producto);
  }
  for (const o of g.values()) { if (!o.var) o.var = []; if (!o.tok) o.tok = tokens(o.key); }
  return [...g.values()];
}
function mismaVariante(a, b) {
  if (a.var.length && b.var.length) return a.var.some((v) => b.var.includes(v));
  return !a.var.length && !b.var.length;
}
function compatible(a, b) {
  if (!a.piezas.length || firma(a.piezas) !== firma(b.piezas)) return false;
  if (!mismaVariante(a, b)) return false;
  if (a.piezas.length === 1 && a.piezas[0][1] === 1 && jacc(a.tok, b.tok) < 0.34) return false;
  return true;
}
function precioCanal(grupo, canal) {
  const arr = grupo.canales[canal];
  return arr && arr.length ? moda(arr) : null;
}
function precioTga(tga, kfc) {
  const comunes = CANALES.filter((c) => precioCanal(tga, c) && precioCanal(kfc, c));
  for (const c of [...comunes, ...CANALES]) {
    const p = precioCanal(tga, c);
    if (p) return { precio: p, canal: c };
  }
  return { precio: null, canal: null };
}

function solaGenerica(pz) {
  return pz.length === 1 && pz[0][1] === 1 && (pz[0][0] === 'bebida' || pz[0][0] === 'papa');
}
function fila(a, b, nivel, como, otros) {
  const pre = precioTga(a, b);
  const canales = {};
  for (const canal of CANALES) canales[canal] = precioCanal(a, canal);
  return {
    nivel, como, score: Math.round(jacc(a.tok, b.tok) * 100) / 100,
    tga: [...a.nombres].sort((x, y) => x.length - y.length)[0],
    tga_nombres: [...a.nombres],
    kfc_ref: [...b.nombres].sort((x, y) => x.length - y.length)[0],
    kfc_productos: [...b.nombres],
    tga_componentes: a.piezas.map(([pieza, n]) => ({ pieza, n })),
    kfc_componentes: b.piezas.map(([pieza, n]) => ({ pieza, n })),
    tga_detalle: a.desc, kfc_detalle: b.desc,
    seccion: a.seccion || b.seccion || '',
    tga_precio: pre.precio, canal_precio: pre.canal, canales,
    otros: (otros || []).map((x) => [...x.nombres].sort((p, q) => p.length - q.length)[0]),
    tga_key: a.key, kfc_key: b.key,
  };
}
function solapeTipos(a, b) {
  const ta = new Set(a.piezas.map((x) => x[0]));
  const tb = new Set(b.piezas.map((x) => x[0]));
  if (!ta.size || !tb.size) return 0;
  let i = 0; for (const t of ta) if (tb.has(t)) i++;
  return i / (ta.size + tb.size - i);
}

// Exacto: mismas piezas y un solo KFC, o el nombre distintivo desempata.
// Medio: mismas piezas y varios KFC; se propone el nombre más cercano.
// Bajo: el nombre se parece, o las piezas son del mismo tipo con otra cantidad.
function proponer(registros) {
  const tga = agrupar(registros, 'Tarragona');
  const kfc = agrupar(registros, 'KFC');
  const usadosT = new Set(), usadosK = new Set();
  const pares = [];
  const calzan = (a) => kfc.filter((b) => compatible(a, b)).map((b) => ({ b, nombre: jacc(a.tok, b.tok) })).sort((x, y) => y.nombre - x.nombre || x.b.key.localeCompare(y.b.key));

  const exactos = [];
  for (const a of tga) {
    const cands = calzan(a);
    if (cands.length === 1) exactos.push({ a, b: cands[0].b, nombre: cands[0].nombre });
    else if (cands.length > 1 && cands[0].nombre >= 0.5 && cands[0].nombre - cands[1].nombre >= 0.15) exactos.push({ a, b: cands[0].b, nombre: cands[0].nombre });
  }
  exactos.sort((x, y) => y.nombre - x.nombre);
  for (const c of exactos) {
    if (usadosT.has(c.a.key) || usadosK.has(c.b.key)) continue;
    usadosT.add(c.a.key); usadosK.add(c.b.key);
    pares.push(fila(c.a, c.b, 'exacto', c.nombre >= 0.5 ? 'nombre' : 'piezas', []));
  }

  const medios = [];
  for (const a of tga) {
    if (usadosT.has(a.key)) continue;
    const todos = calzan(a);
    if (todos.length < 2) continue;
    const libres = todos.filter((c) => !usadosK.has(c.b.key));
    if (!libres.length) continue;
    medios.push({ a, libres, nombre: libres[0].nombre });
  }
  medios.sort((x, y) => y.nombre - x.nombre);
  for (const c of medios) {
    if (usadosT.has(c.a.key)) continue;
    const libres = c.libres.filter((x) => !usadosK.has(x.b.key));
    if (libres.length < 1) continue;
    usadosT.add(c.a.key); usadosK.add(libres[0].b.key);
    pares.push(fila(c.a, libres[0].b, 'medio', 'piezas', libres.slice(1).map((x) => x.b)));
  }

  const bajos = [];
  for (const a of tga) {
    if (usadosT.has(a.key)) continue;
    for (const b of kfc) {
      if (usadosK.has(b.key)) continue;
      if (solaGenerica(a.piezas) && solaGenerica(b.piezas)) continue;
      const nombre = jacc(a.tok, b.tok);
      const tipos = solapeTipos(a, b);
      const distinta = a.piezas.length && firma(a.piezas) !== firma(b.piezas);
      let score = 0;
      if (nombre >= 0.4) score = 1 + nombre;
      if (distinta && tipos >= 0.5) score = Math.max(score, 0.6 + tipos);
      if (score >= 0.6) bajos.push({ a, b, score, nombre });
    }
  }
  bajos.sort((x, y) => y.score - x.score);
  for (const c of bajos) {
    if (usadosT.has(c.a.key) || usadosK.has(c.b.key)) continue;
    usadosT.add(c.a.key); usadosK.add(c.b.key);
    pares.push(fila(c.a, c.b, 'bajo', c.nombre >= 0.4 ? 'nombre' : 'piezas', []));
  }
  return pares;
}

function cruzar() {
  const db = delivery.load();
  const semanas = db.collections.semanas || {};
  const todos = Object.values(semanas).flatMap((s) => s.registros || []);
  const nuevos = proponer(todos);
  const prev = db.docs['equivalencias/delivery'] || { pares: [] };
  const porClave = new Map((prev.pares || []).map((p) => [p.tga_key + '|' + p.kfc_key, p]));
  let n = 0;
  for (const p of prev.pares || []) { const m = /^D(\d+)$/.exec(p.id || ''); if (m) n = Math.max(n, Number(m[1])); }
  const fijados = (prev.pares || []).filter((p) => p.estado === 'confirmado' || p.estado === 'descartado');
  const fijadas = new Set(fijados.map((p) => p.tga_key + '|' + p.kfc_key));
  const pares = [...fijados];
  for (const p of nuevos) {
    const k = p.tga_key + '|' + p.kfc_key;
    if (fijadas.has(k)) continue;
    const antes = porClave.get(k);
    pares.push({ ...p, id: antes ? antes.id : 'D' + String(++n).padStart(3, '0'), estado: antes && antes.estado === 'confirmado' ? 'confirmado' : 'propuesto' });
  }
  // Un producto ya confirmado no se vuelve a proponer con otro par.
  const tgaFijo = new Set(fijados.map((p) => p.tga_key));
  const kfcFijo = new Set(fijados.map((p) => p.kfc_key));
  const limpios = pares.filter((p) => p.estado !== 'propuesto' || (!tgaFijo.has(p.tga_key) && !kfcFijo.has(p.kfc_key)) || fijadas.has(p.tga_key + '|' + p.kfc_key));
  db.docs['equivalencias/delivery'] = {
    fuente: 'Cruce delivery. La relación queda guardada; el precio es el de cada semana.',
    actualizado: new Date().toISOString(),
    pares: limpios,
  };
  publicar(db, limpios);
  const version = delivery.save();
  const activos = limpios.filter((p) => p.estado !== 'descartado' && (p.nivel === 'exacto' || p.estado === 'confirmado'));
  return { version, pares: limpios.length, exactos: limpios.filter((p) => p.nivel === 'exacto').length, medios: limpios.filter((p) => p.nivel === 'medio' && p.estado === 'propuesto').length, bajos: limpios.filter((p) => p.nivel === 'bajo' && p.estado === 'propuesto').length, cuentan: activos.length };
}

function publicar(db, pares) {
  const semanas = db.collections.semanas || {};
  const cuentan = pares.filter((p) => p.estado !== 'descartado' && (p.nivel === 'exacto' || p.estado === 'confirmado'));
  for (const semana of Object.keys(semanas).sort()) {
    const d = semanas[semana];
    const regs = d.registros || [];
    const precios = {};
    for (const p of cuentan) {
      const hit = regs.filter((r) => r.marca === 'Tarragona' && p.tga_nombres.includes(r.producto));
      const kfcHit = regs.filter((r) => r.marca === 'KFC' && p.kfc_productos.includes(r.producto));
      if (!hit.length) continue;
      const porCanal = {};
      for (const r of hit) (porCanal[r.canal] = porCanal[r.canal] || []).push(Number(r.precio));
      const comunes = CANALES.filter((c) => porCanal[c] && kfcHit.some((r) => r.canal === c));
      for (const c of [...comunes, ...CANALES]) if (porCanal[c] && porCanal[c].length) { precios[p.id] = moda(porCanal[c]); p.tga_precio = precios[p.id]; p.canal_precio = c; break; }
    }
    d.precios_tarragona = { fuente: 'delivery', at: new Date().toISOString(), precios };
  }
  db.docs['equivalencias/kfc_tga'] = {
    fuente: 'Entran a la diferencia los pares exactos y los que se aceptaron. Medio y bajo esperan revisión.',
    pares: cuentan.map((p) => ({
      id: p.id, seccion: p.seccion, kfc_ref: p.kfc_ref, kfc_productos: p.kfc_productos,
      tga: p.tga, tga_precio: p.tga_precio, kfc_detalle: p.kfc_detalle, tga_detalle: p.tga_detalle,
    })),
    revision: pares.filter((p) => (p.nivel === 'medio' || p.nivel === 'bajo') && p.estado === 'propuesto').map((p) => ({
      id: p.id, nivel: p.nivel, tga: p.tga, tga_nombres: p.tga_nombres, kfc_ref: p.kfc_ref, kfc_productos: p.kfc_productos,
      tga_componentes: p.tga_componentes, kfc_componentes: p.kfc_componentes, otros: p.otros || [],
      tga_detalle: p.tga_detalle, kfc_detalle: p.kfc_detalle,
    })),
  };
}

function decidir(id, estado) {
  if (estado !== 'confirmado' && estado !== 'descartado') { const e = new Error('La decisión tiene que ser confirmado o descartado.'); e.status = 400; throw e; }
  const db = delivery.load();
  const doc = db.docs['equivalencias/delivery'];
  const p = doc && (doc.pares || []).find((x) => x.id === id);
  if (!p) { const e = new Error('No está ese par.'); e.status = 400; throw e; }
  if (p.nivel === 'exacto') { const e = new Error('El par exacto ya entra a la comparación.'); e.status = 400; throw e; }
  p.estado = estado;
  publicar(db, doc.pares);
  const version = delivery.save();
  return { version, id, estado };
}

module.exports = { proponer, cruzar, decidir, piezas };
