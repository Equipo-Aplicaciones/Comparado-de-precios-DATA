// Carga dos semanas de delivery en un archivo temporal y comprueba los indicadores.
// No escribe data/db.json.
'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dbJson = path.join(__dirname, '..', 'data', 'db.json');
const antes = fs.existsSync(dbJson) ? crypto.createHash('sha256').update(fs.readFileSync(dbJson)).digest('hex') : null;
process.env.DELIVERY_FILE = path.join(os.tmpdir(), 'db-delivery-test-' + process.pid + '.json');
const { cargarSemana } = require('../lib/delivery');
const delivery = require('../lib/delivery-store');

const modo = (arr) => { const c = new Map(); let best = null, n = 0; for (const v of arr) c.set(v, (c.get(v) || 0) + 1); for (const [v, k] of c) if (k > n || (k === n && v < best)) { best = v; n = k; } return best; };
const locales = ['Local Norte', 'Local Sur'];
const productos = Array.from({ length: 10 }, (_, i) => ({ producto: 'Combo ' + (i + 1), precio: 1000 + i * 100 }));
function filas(semanaPrecios) {
  const out = [];
  for (const local of locales) for (const p of productos) out.push({ local, marca: 'KFC', producto: p.producto, seccion: 'Combos', precio: semanaPrecios(p), es_promo: false, soporte: 'Panel' });
  out.push({ local: locales[0], marca: 'KFC', producto: 'Promo Bucket', seccion: 'Combos', precio: 4990, es_promo: true, soporte: 'Panel' });
  return out;
}
const pares = [{ id: 'K001', seccion: 'Combos', kfc_ref: 'Combo 1', kfc_productos: ['Combo 1'], tga: 'Combo Tarragona 1', tga_precio: 900, canales: { pedidosya: 900, uber: 950, rappi: 920, web: 900 } }];

const s1 = cargarSemana({ semana: '2026-12-07', registros: filas((p) => p.precio), pares });
const s2 = cargarSemana({ semana: '2026-12-14', registros: filas((p) => p.producto === 'Combo 1' ? 1500 : p.precio), pares });
const db = delivery.all();
const w1 = db.collections.semanas['2026-12-07'];
const w2 = db.collections.semanas['2026-12-14'];
const precio = (w, prod) => modo(w.registros.filter((r) => r.producto === prod && !r.es_promo).map((r) => r.precio));
const k1 = precio(w1, 'Combo 1'), k2 = precio(w2, 'Combo 1');
const tga = w2.precios_tarragona.precios.K001;
const dif = tga - k2;
const promos = w2.registros.filter((r) => r.es_promo).length;
const listas = w2.menu_precio.listas.length;
const cobertura = new Set(w2.fotos.map((f) => f.local)).size;
const indice = tga / k2 * 100;
if (k1 !== 1000 || k2 !== 1500) throw new Error('precio común ' + k1 + ' → ' + k2);
if (dif !== 900 - 1500) throw new Error('diferencia ' + dif);
if (k2 - k1 !== 500) throw new Error('cambio ' + (k2 - k1));
if (listas < 1) throw new Error('sin listas');
if (promos < 1) throw new Error('sin promo');
if (cobertura !== 2) throw new Error('cobertura ' + cobertura);
if (indice !== 60) throw new Error('índice ' + indice);
if (s1.registros < 1 || s2.listas < 1) throw new Error('resumen de carga vacío');
const despues = fs.existsSync(dbJson) ? crypto.createHash('sha256').update(fs.readFileSync(dbJson)).digest('hex') : null;
if (antes !== despues) throw new Error('db.json de tienda cambió');
fs.unlinkSync(process.env.DELIVERY_FILE);
console.log('delivery ok: común ' + k1 + '→' + k2 + ', diferencia ' + dif + ', listas ' + listas + ', promos ' + promos + ', cobertura ' + cobertura + ', índice ' + indice);
