// Carga una semana de delivery en db-delivery.json. No abre data/db.json.
'use strict';
const delivery = require('./delivery-store');
const { menuPrecio } = require('./procesar');

const lunes = (s) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  return new Date(s + 'T12:00:00Z').getUTCDay() === 1;
};
const num = (v) => { const n = Math.round(Number(v)); return n > 0 ? n : null; };
function mal(msg) { const e = new Error(msg); e.status = 400; throw e; }

function normalizarRegistro(r, i) {
  const precio = num(r && r.precio);
  const local = String((r && r.local) || '').trim();
  const producto = String((r && r.producto) || '').trim();
  if (!local || !producto || !precio) return null;
  return {
    id: String((r && r.id) || ('D' + (i + 1))),
    local, marca: String((r && r.marca) || 'KFC').trim() || 'KFC', producto,
    seccion: String((r && r.seccion) || 'Combos').trim() || 'Combos',
    precio, es_promo: !!(r && r.es_promo), soporte: String((r && r.soporte) || 'Panel'),
    confianza: 'alta', validado: true, descripcion: String((r && r.descripcion) || ''),
  };
}
function normalizarPar(p) {
  const kfc = String((p && (p.kfc_ref || p.producto)) || '').trim();
  const tga = String((p && p.tga) || '').trim();
  const precio = num(p && p.tga_precio);
  if (!kfc || !tga || !precio) return null;
  const nombres = Array.isArray(p.kfc_productos) && p.kfc_productos.length ? p.kfc_productos.map((x) => String(x).trim()).filter(Boolean) : [kfc];
  if (!nombres.includes(kfc)) nombres.unshift(kfc);
  return {
    id: String((p && p.id) || '').trim(), seccion: String((p && p.seccion) || '').trim(),
    kfc_ref: kfc, kfc_productos: nombres, tga, tga_precio: precio,
    canales: (p && p.canales) || null,
  };
}

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const CANAL = { pedidosya: 'pedidosya', ubereats: 'uber', uber: 'uber', rappi: 'rappi', web: 'web' };

function lunesDe(iso) {
  const dia = String(iso || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) mal('El scrape no trae fecha.');
  const dt = new Date(dia + 'T12:00:00Z');
  const diff = (dt.getUTCDay() + 6) % 7;
  dt.setUTCDate(dt.getUTCDate() - diff);
  return dt.toISOString().slice(0, 10);
}
const CANAL_NOMBRE = { pedidosya: 'PedidosYa', uber: 'Uber', rappi: 'Rappi', web: 'Web' };
// El scrape es de un local, pero el precio Tarragona delivery es el mismo en toda la cadena.
function localMuestra(canal) {
  return 'Muestra · ' + (CANAL_NOMBRE[canal] || canal);
}
function localKfc(nombre) {
  const s = String(nombre || '').replace(/\s+/g, ' ').replace(/\s*-\s*/g, ' ').trim();
  if (!s) mal('El scrape KFC no trae local.');
  return s;
}
function filasScrape(items, local, canal, marca) {
  const propios = [];
  (Array.isArray(items) ? items : []).forEach((it, i) => {
    if (it && it.available === false) return;
    const precio = num(it && it.price_clp);
    const producto = String((it && it.name) || '').trim();
    if (!precio || !producto) return;
    propios.push({
      id: marca.slice(0, 3).toLowerCase() + '-' + canal + '-' + (i + 1), local, marca, canal, producto,
      seccion: String(it.category || '').trim(), precio,
      precio_antes: num(it.original_price_clp),
      es_promo: !!(it.has_offer || it.offer_label),
      soporte: 'App', confianza: 'alta', validado: true,
      descripcion: String(it.description || '').trim(),
    });
  });
  return propios;
}
function fotoDe(local, fotos) {
  if (!fotos.some((f) => f.local === local && !f.repetida_de)) fotos.push({ local, tipo: 'Menú', legibilidad: 'buena' });
}
function guardarSemana(semana, d, paresOk) {
  d.menu_precio = menuPrecio(d);
  const db = delivery.load();
  db.collections.semanas[semana] = d;
  if (paresOk) db.docs['equivalencias/kfc_tga'] = { fuente: 'delivery', pares: paresOk };
  return delivery.save();
}

// Reemplaza los precios KFC de esa semana. Conserva el menú Tarragona ya cargado.
function cargarSemana({ semana, registros, pares } = {}) {
  if (!lunes(semana)) mal('La semana tiene que ser el lunes, en formato AAAA-MM-DD.');
  const regs = (Array.isArray(registros) ? registros : []).map(normalizarRegistro).filter(Boolean);
  if (!regs.length) mal('No hay precios válidos (local, producto y precio).');
  for (const r of regs) r.marca = 'KFC';
  const db = delivery.load();
  const prev = db.collections.semanas[semana] || {};
  const tga = (prev.registros || []).filter((r) => r.marca === 'Tarragona');
  const fotos = (prev.fotos || []).filter((f) => tga.some((r) => r.local === f.local));
  for (const local of new Set(regs.map((r) => r.local))) fotoDe(local, fotos);
  const paresOk = Array.isArray(pares) ? pares.map(normalizarPar).filter(Boolean) : null;
  const precios = { ...((prev.precios_tarragona && prev.precios_tarragona.precios) || {}) };
  for (const p of paresOk || []) if (p.id) precios[p.id] = p.tga_precio;
  const d = {
    fotos, registros: [...tga, ...regs], registros_tarragona: prev.registros_tarragona || tga,
    precios_tarragona: { fuente: 'delivery', at: new Date().toISOString(), precios },
  };
  const version = guardarSemana(semana, d, paresOk);
  return { version, semana, registros: regs.length, locales: new Set(regs.map((r) => r.local)).size, pares: paresOk ? paresOk.length : null, listas: (d.menu_precio.listas || []).length, promociones: regs.filter((r) => r.es_promo).length };
}

// Recibe un scrape de app (PedidosYa, Uber, Rappi o web). El local queda como muestra de la cadena. No borra el KFC de la semana.
function cargarTarragona(snap) {
  if (!snap || snap.brand && norm(snap.brand) !== 'tarragona') mal('Este scrape no es de Tarragona.');
  const canal = CANAL[norm(snap.aggregator)];
  if (!canal) mal('Agregador no reconocido.');
  const local = localMuestra(canal);
  const semana = lunesDe(snap.scraped_at || snap.run_id);
  const propios = filasScrape(snap.items, local, canal, 'Tarragona');
  if (!propios.length) mal('El scrape no trae precios.');
  const db = delivery.load();
  const prev = db.collections.semanas[semana] || {};
  const kfc = (prev.registros || []).filter((r) => r.marca !== 'Tarragona');
  const otros = (prev.registros || []).filter((r) => r.marca === 'Tarragona' && r.canal !== canal);
  const registros = [...kfc, ...otros, ...propios];
  const fotos = [];
  for (const l of new Set(registros.map((r) => r.local))) fotoDe(l, fotos);
  const d = {
    fotos, registros, registros_tarragona: registros.filter((r) => r.marca === 'Tarragona'),
    precios_tarragona: prev.precios_tarragona || { fuente: 'delivery', at: new Date().toISOString(), precios: {} },
  };
  const version = guardarSemana(semana, d, null);
  require('./cruce-delivery').cruzar();
  return { version, semana, canal, local, productos: propios.length, promociones: propios.filter((r) => r.es_promo).length };
}

// Recibe un scrape KFC de una app. Se suma a la semana (lunes) sin borrar las otras apps ni el menú Tarragona.
function cargarKfc(snap) {
  if (!snap || snap.brand && norm(snap.brand) !== 'kfc') mal('Este scrape no es de KFC.');
  const canal = CANAL[norm(snap.aggregator)];
  if (!canal) mal('Agregador no reconocido.');
  const local = localKfc(snap.store && snap.store.store_name);
  const semana = lunesDe(snap.scraped_at || snap.run_id);
  const propios = filasScrape(snap.items, local, canal, 'KFC');
  if (!propios.length) mal('El scrape no trae precios.');
  const db = delivery.load();
  const prev = db.collections.semanas[semana] || {};
  const tga = (prev.registros || []).filter((r) => r.marca === 'Tarragona');
  const otros = (prev.registros || []).filter((r) => r.marca !== 'Tarragona' && !(r.canal === canal && r.local === local));
  const registros = [...tga, ...otros, ...propios];
  const fotos = [];
  for (const l of new Set(registros.map((r) => r.local))) fotoDe(l, fotos);
  const d = {
    fotos, registros, registros_tarragona: tga,
    precios_tarragona: prev.precios_tarragona || { fuente: 'delivery', at: new Date().toISOString(), precios: {} },
  };
  const version = guardarSemana(semana, d, null);
  require('./cruce-delivery').cruzar();
  return { version, semana, canal, local, productos: propios.length, promociones: propios.filter((r) => r.es_promo).length };
}

module.exports = { cargarSemana, cargarTarragona, cargarKfc };
