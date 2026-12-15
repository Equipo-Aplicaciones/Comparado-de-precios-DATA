// Proceso semanal: SharePoint → fotos → lectura con Claude → documento de la semana en el dashboard.
// Es incremental: al volver a ejecutarlo solo se leen las fotos nuevas de la carpeta.
'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const store = require('./store');
const sp = require('./sharepoint');
const lector = require('./lector');
const { semanaDeCarpeta, indiceLocales, interpretarPorLocal } = require('./nombres');
const planilla = require('./planilla');

const PARALELO = Math.max(1, Number(process.env.LECTURA_PARALELO || 3));
const MENU_SECCIONES = ['Combos', 'Boxes', 'Twister y Sándwiches', 'Para compartir', 'Buckets', 'Agregados y postres'];
const confiable = (r) => r.confianza === 'alta' || r.validado === true;
const LISTA_MIN = Number(process.env.LISTA_MIN_PRODUCTOS) || 10; // productos al mismo precio para reconocer una lista
const LISTA_TOL = Number(process.env.LISTA_TOLERANCIA) || 2; // diferencias puntuales que no abren una lista nueva
// Validación automática por calidad (2026-11-24): las lecturas de confianza alta y media entran solas al análisis
// (validado: true, validacion: 'automatica'); las de confianza baja se descartan solas y se guardan aparte en
// registros_descartados (el dashboard no las lee). Los editores ya no confirman lecturas: solo aprueban los textos.
const CALIDAD_DESCARTE = new Set(['baja']);
function clasificar(d, r) {
  if (CALIDAD_DESCARTE.has(r.confianza)) { (d.registros_descartados = d.registros_descartados || []).push({ ...r, descartado: true, validacion: 'automatica', motivo_descarte: 'Calidad baja: lectura dudosa, descartada automáticamente.' }); return; }
  d.registros.push({ ...r, validado: true, validacion: 'automatica' });
}
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const modo = (arr) => { const c = new Map(); for (const v of arr) c.set(v, (c.get(v) || 0) + 1); let best = null, n = 0; for (const [v, k] of c) if (k > n || (k === n && v < best)) { best = v; n = k; } return best; };
const mediana = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// ---------- estado del proceso (uno a la vez) ----------
let job = null;
const ULTIMO = () => path.join(store.DATA_DIR, 'ultimo-proceso.json');
function estado() {
  if (job) return job;
  try { return JSON.parse(fs.readFileSync(ULTIMO(), 'utf8')); } catch { return null; }
}
function log(msg, tipo = 'info') { if (job) { job.log.push({ at: new Date().toISOString(), tipo, msg }); if (job.log.length > 400) job.log.shift(); } console.log(`[proceso] ${msg}`); }

// ---------- utilidades de datos ----------
// Maestro de locales + alias de carpetas agregados con scripts/alias-local.js (data/alias-locales.json).
const maestro = () => {
  const locs = ((store.getDoc('locales/maestro') || {}).locales) || [];
  let alias = {}; try { alias = JSON.parse(fs.readFileSync(path.join(store.DATA_DIR, 'alias-locales.json'), 'utf8')); } catch {}
  if (!Object.keys(alias).length) return locs;
  return locs.map((l) => { const extra = Object.keys(alias).filter((k) => alias[k] === l.local); return extra.length ? { ...l, carpetas: [...(l.carpetas || []), ...extra] } : l; });
};
const equivalencias = () => ((store.getDoc('equivalencias/kfc_tga') || {}).pares) || [];
function correccionesDe(sem) {
  return Object.values(store.all().collections.correcciones).filter((c) => c.semana === sem).sort((a, b) => (a.at || '').localeCompare(b.at || ''));
}
// Igual que registros() del dashboard: aplica correcciones y quita fotos replicadas y descartes.
function registros(sem) {
  const d = store.all().collections.semanas[sem]; if (!d) return [];
  const rep = new Set((d.fotos || []).filter((f) => f.repetida_de).map((f) => f.local + '|' + f.foto));
  const base = (d.registros || []).filter((r) => !rep.has(r.local + '|' + r.foto));
  const byId = new Map();
  for (const c of correccionesDe(sem)) byId.set(c.registro_id, { ...(byId.get(c.registro_id) || {}), ...(c.cambios || (c.campo ? { [c.campo]: c.valor_nuevo } : {})) });
  return base.map((r) => (byId.has(r.id) ? { ...r, ...byId.get(r.id), corregido: true } : r)).filter((r) => !r.descartado);
}
function catalogo() {
  const sec = {};
  // Primero los nombres KFC de la planilla de equivalencias (área Comercial): son la llave del cruce con Tarragona.
  const doc = store.getDoc('equivalencias/kfc_tga') || {};
  for (const p of [...(doc.pares || []), ...(doc.kfc_sin_par || [])]) if (p.kfc_ref) (sec[p.seccion || 'Combos'] = sec[p.seccion || 'Combos'] || new Set()).add(p.kfc_ref);
  for (const d of Object.values(store.all().collections.semanas)) for (const r of d.registros || []) {
    if (r.marca !== 'KFC' || !confiable(r)) continue;
    (sec[r.seccion] = sec[r.seccion] || new Set()).add(r.producto);
  }
  return Object.fromEntries(Object.entries(sec).map(([k, v]) => [k, [...v].slice(0, 80)]));
}
function indiceHashes(excepto) {
  const idx = new Map();
  for (const [s, d] of Object.entries(store.all().collections.semanas)) {
    if (s === excepto) continue;
    for (const f of [...(d.fotos || []), ...(d.fotos_tarragona || [])]) if (f.sha && !f.repetida_de && !f.duplicada_de && !idx.has(f.sha)) idx.set(f.sha, { semana: s, foto: f.foto });
  }
  return idx;
}

// ---------- revisar carpeta (sin descargar ni leer) ----------
async function revisar(carpeta) {
  const semana = semanaDeCarpeta(carpeta);
  if (!semana) throw new Error(`Semana no válida: "${carpeta}". Usa el lunes de la semana (AAAA-MM-DD).`);
  const idx = indiceLocales(maestro());
  const archivos = await sp.archivosSemana(semana);
  const d = semana ? store.all().collections.semanas[semana] : null;
  const hechos = new Set([...(d && d.fotos || []), ...(d && d.fotos_tarragona || [])].map((f) => f.sp_id).filter(Boolean));
  const filas = archivos.map((a) => {
    const f = interpretarPorLocal(a.ruta, idx);
    if (a.aviso) f.avisos.push(a.aviso);
    return { ...f, id: a.id, tamano: a.tamano, subidoPor: a.subidoPor, procesado: hechos.has(a.id) };
  });
  const sinLocal = [...new Set(filas.filter((f) => !f.error && !f.local).map((f) => f.carpetaLocal))];
  const locales = new Set(filas.filter((f) => f.local).map((f) => f.local));
  return { carpeta, semana, total: filas.length, nuevos: filas.filter((f) => !f.procesado && !f.error).length, locales: locales.size, carpetas_sin_local: sinLocal, filas };
}

// ---------- derivados del documento de la semana ----------
function derivar(d) {
  const legP = { buena: 2, regular: 1, mala: 0 };
  const validas = (d.fotos || []).filter((f) => !f.repetida_de);
  const mejor = (tipo) => {
    const out = {};
    for (const f of validas.filter((x) => x.tipo === tipo)) {
      const n = (d.registros || []).filter((r) => r.foto === f.foto && r.local === f.local).length;
      const p = (legP[f.legibilidad] || 0) * 1000 + n;
      if (!out[f.local] || p > out[f.local]._p) out[f.local] = { archivo: f.ruta || f.foto, asset_id: f.asset_id, foto: f.foto, legibilidad: f.legibilidad, url: f.url, _p: p };
    }
    for (const k in out) delete out[k]._p;
    return out;
  };
  d.foto_menu = mejor('Menú');
  d.foto_lienzo = mejor('Lienzo');
  d.foto_urls = Object.fromEntries((d.fotos || []).filter((f) => f.url).map((f) => [f.local + '|' + f.foto, f.url]));
  d.fotos_promo = validas.filter((f) => f.tipo === 'Promoción').map((f) => ({ archivo: f.ruta || f.foto, asset_id: f.asset_id, foto: f.foto, local: f.local, nota: f.nota || '', url: f.url }));
  if (!d.menu_precio || d.menu_precio.estado === 'propuesto') d.menu_precio = menuPrecio(d);
  // Precio Tarragona vigente al procesar la semana (por ID K### de la planilla): la pestaña Evolución mensual
  // lo usa para que un cambio posterior de la planilla no reescriba la historia. Se guarda una sola vez.
  if (!d.precios_tarragona) {
    const precios = {}; for (const p of equivalencias()) if (p.id && p.tga_precio != null) precios[p.id] = p.tga_precio;
    if (Object.keys(precios).length) d.precios_tarragona = { at: new Date().toISOString(), fuente: 'planilla', precios };
  }
  return d;
}

// Menú Precio: agrupa locales cuyos precios de menuboard coinciden (regla fija, sin Claude).
function menuPrecio(d) {
  const rep = new Set((d.fotos || []).filter((f) => f.repetida_de).map((f) => f.local + '|' + f.foto));
  const regs = (d.registros || []).filter((r) => confiable(r) && MENU_SECCIONES.includes(r.seccion) && r.soporte !== 'Tótem' && !r.es_promo && !rep.has(r.local + '|' + r.foto) && r.local !== 'Sin identificar');
  const porProd = new Map();
  for (const r of regs) { if (!porProd.has(r.producto)) porProd.set(r.producto, new Map()); const m = porProd.get(r.producto); (m.get(r.local) || m.set(r.local, []).get(r.local)).push(Number(r.precio)); }
  const comunes = [...porProd].filter(([, m]) => m.size >= 2);
  const vec = new Map();
  for (const [p, m] of comunes) for (const [l, ps] of m) { if (!vec.has(l)) vec.set(l, new Map()); vec.get(l).set(p, modo(ps)); }
  const locales = [...new Set((d.fotos || []).filter((f) => !f.repetida_de && f.local !== 'Sin identificar').map((f) => f.local))].sort();
  // Regla (pedida por Comercial 2026-12-01): una lista de precios existe solo si se sostiene en LISTA_MIN (10) o más
  // productos con el mismo precio. Diferencias puntuales (hasta LISTA_TOL = 2 productos, o hasta 20% de los
  // productos en común) no abren una lista nueva.
  const MIN = LISTA_MIN, TOL = LISTA_TOL;
  const comparar = (v, precios) => { let ig = 0, di = 0; for (const [p, x] of v) if (precios.has(p)) (precios.get(p) === x ? ig++ : di++); return { ig, di }; };
  const tolera = (ig, di) => di <= Math.max(TOL, Math.floor((ig + di) * 0.2));
  // Un local se suma a una lista si calza con ella (≥ 3 productos en común, diferencias dentro de la tolerancia);
  // solo abre una lista nueva si tiene MIN o más productos propios que no calzan con ninguna.
  const calza = (s) => s.ig >= 3 && s.ig > s.di && tolera(s.ig, s.di);
  const grupos = []; const chicos = []; const detalle = {};
  for (const l of [...vec.keys()].sort((a, b) => vec.get(b).size - vec.get(a).size || a.localeCompare(b))) {
    const v = vec.get(l);
    if (v.size < MIN) { chicos.push(l); continue; }
    let g = null, best = null;
    for (const c of grupos) { const s = comparar(v, c.precios); if (calza(s) && (!best || s.ig > best.ig)) { g = c; best = s; } }
    if (!g) { g = { locales: [], precios: new Map(), votos: new Map() }; grupos.push(g); best = { ig: v.size, di: 0 }; }
    g.locales.push(l); detalle[l] = { iguales: best.ig, distintos: best.di, productos: v.size };
    for (const [p, x] of v) { const vt = g.votos.get(p) || new Map(); vt.set(x, (vt.get(x) || 0) + 1); g.votos.set(p, vt); }
    for (const [p, vt] of g.votos) g.precios.set(p, [...vt].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0]);
  }
  // Locales con menos de MIN productos comparables no definen una lista: se suman a la lista con la que calzan
  // (al menos 3 productos en común y dentro de la tolerancia); si no calzan con ninguna quedan Sin clasificar.
  const sinClasificar = {};
  for (const l of chicos) {
    const v = vec.get(l); let g = null, best = null;
    for (const c of grupos) { const s = comparar(v, c.precios); if (calza(s) && (!best || s.ig > best.ig)) { g = c; best = s; } }
    if (g) { g.locales.push(l); detalle[l] = { iguales: best.ig, distintos: best.di, productos: v.size, menor: true }; }
    else sinClasificar[l] = `Solo ${v.size} ${v.size === 1 ? 'producto comparable' : 'productos comparables'} y no calza con ninguna lista`;
  }
  for (const l of locales) if (!vec.has(l) && !sinClasificar[l]) sinClasificar[l] = 'Sin precios de menú confirmados';
  const med = new Map(comunes.map(([p, m]) => [p, mediana([...m.values()].map(modo))]));
  for (const g of grupos) g.nivel = mediana([...g.precios].filter(([p]) => med.get(p)).map(([p, x]) => x / med.get(p))) || 1;
  grupos.sort((a, b) => a.nivel - b.nivel);
  const asignacion = Object.fromEntries(locales.map((l) => [l, null]));
  grupos.forEach((g, i) => { for (const l of g.locales) asignacion[l] = i + 1; });
  return {
    asignacion,
    listas: grupos.map((g, i) => ({ lista: i + 1, locales: g.locales.slice().sort(), productos: g.precios.size })),
    detalle, sin_clasificar: sinClasificar, regla: { min_productos: MIN, tolerancia: TOL },
    criterio: `Se comparan solo precios confirmados de menuboard (sin lienzo, promociones ni tótem) de productos que aparecen en varios locales. Una lista de precios existe solo si se sostiene en ${MIN} o más productos con el mismo precio; diferencias puntuales en 1 o ${TOL} productos no abren una lista nueva. Menú Precio 1 es la lista más barata de la semana; las siguientes se numeran de menor a mayor precio.`,
    estado: 'propuesto',
    propuesto_por: 'Cálculo automático',
  };
}

// ---------- hechos para que Claude redacte (todas las cifras salen de aquí) ----------
function hechos(sem) {
  const S = store.all().collections.semanas;
  const orden = Object.keys(S).sort(); const prev = orden[orden.indexOf(sem) - 1] || null;
  const d = S[sem]; const regs = registros(sem);
  const locs = (s) => new Set((S[s] && S[s].fotos || []).filter((f) => !f.repetida_de && f.local !== 'Sin identificar').map((f) => f.local));
  const L = locs(sem), Lp = prev ? locs(prev) : new Set();
  const out = {
    semana: sem, semana_anterior: prev,
    total_locales_maestro: maestro().length,
    locales_que_reportaron: L.size, locales_que_reportaron_semana_anterior: prev ? Lp.size : null,
    locales_que_dejaron_de_reportar: [...Lp].filter((l) => !L.has(l)),
    locales_nuevos_que_reportaron: [...L].filter((l) => !Lp.has(l)),
    fotos_validas: (d.fotos || []).filter((f) => !f.repetida_de).length,
    fotos_replicadas_de_otra_semana: (d.fotos || []).filter((f) => f.repetida_de).map((f) => ({ local: f.local, foto: f.foto, semana_original: f.repetida_de.semana })),
    fotos_sin_local_identificado: (d.fotos || []).filter((f) => f.local === 'Sin identificar').length,
    archivos_con_problemas: (d.avisos_carga || []).slice(0, 20),
    precios_confirmados: regs.filter(confiable).length,
    lecturas_por_revisar: regs.filter((r) => !confiable(r)).length,
    calidad_lecturas: { alta: regs.filter((r) => r.confianza === 'alta').length, media: regs.filter((r) => r.confianza === 'media').length, baja_descartadas: (d.registros_descartados || []).length },
    marcas: [...new Set(regs.filter(confiable).map((r) => r.marca))],
  };
  // cambios de precio KFC en locales que reportaron ambas semanas
  if (prev) {
    const comunes = [...L].filter((l) => Lp.has(l)); const a = new Map();
    for (const r of registros(prev)) if (confiable(r) && comunes.includes(r.local)) { const k = r.local + '|' + r.producto; if (!a.has(k)) a.set(k, Number(r.precio)); }
    const vistos = new Set(); out.cambios_precio_kfc = [];
    for (const r of regs) { const k = r.local + '|' + r.producto; if (!confiable(r) || !a.has(k) || vistos.has(k)) continue; vistos.add(k); if (a.get(k) !== Number(r.precio)) out.cambios_precio_kfc.push({ local: r.local, producto: r.producto, antes: a.get(k), ahora: Number(r.precio), diferencia: Number(r.precio) - a.get(k) }); }
    out.cambios_precio_kfc = out.cambios_precio_kfc.sort((x, y) => Math.abs(y.diferencia) - Math.abs(x.diferencia)).slice(0, 25);
  }
  // promociones confirmadas
  const pr = new Map();
  for (const r of regs) if (r.es_promo && confiable(r)) { const k = r.producto + '|' + r.precio; if (!pr.has(k)) pr.set(k, { producto: r.producto, precio: Number(r.precio), condicion: r.condicion || 'Todos los días', locales: new Set() }); pr.get(k).locales.add(r.local); }
  out.promociones_kfc = [...pr.values()].map((p) => ({ ...p, locales: p.locales.size })).slice(0, 30);
  // Tarragona vs KFC (precio KFC más común; Tarragona: planilla y, si hay, foto)
  const tg = tarragonaFotos(sem);
  const eq = new Map(); for (const p of equivalencias()) for (const k of (p.kfc_productos || [])) if (!eq.has(k)) eq.set(k, p);
  const g = new Map(); for (const r of regs) if (confiable(r) && r.marca === 'KFC' && r.soporte !== 'Tótem') (g.get(r.producto) || g.set(r.producto, []).get(r.producto)).push(Number(r.precio));
  out.tarragona_vs_kfc = [...g].filter(([p]) => eq.has(p)).map(([p, ps]) => {
    const e = eq.get(p); const kfc = modo(ps); const foto = tg.general[e.tga];
    const t = foto || e.tga_precio;
    return { producto_kfc: p, precio_kfc: kfc, producto_tarragona: e.tga, precio_tarragona_planilla: e.tga_precio, precio_tarragona_foto: foto || null, diferencia_tarragona_menos_kfc: t - kfc, diferencia_pct: Math.round(((t - kfc) / kfc) * 1000) / 10 };
  });
  // Pantallas Tarragona vs planilla
  out.tarragona_pantalla_vs_planilla = [];
  for (const [local, ps] of Object.entries(tg.porLocal)) for (const [prod, precio] of Object.entries(ps)) {
    const e = equivalencias().find((p) => p.tga === prod); if (!e) continue;
    if (precio !== e.tga_precio && precio !== e.tga_precio2) out.tarragona_pantalla_vs_planilla.push({ local, producto: prod, precio_pantalla: precio, planilla_precio1: e.tga_precio, planilla_precio2: e.tga_precio2 || null });
  }
  out.locales_con_fotos_tarragona = Object.keys(tg.porLocal).length;
  return out;
}
// Precios Tarragona leídos de las fotos (solo confianza alta), por local y en general (moda).
function tarragonaFotos(sem) {
  const d = store.all().collections.semanas[sem] || {};
  const rep = new Set((d.fotos_tarragona || []).filter((f) => f.repetida_de).map((f) => f.local + '|' + f.foto));
  const porLocal = {}, todos = {};
  for (const r of d.registros_tarragona || []) {
    if (r.confianza !== 'alta' || rep.has(r.local + '|' + r.foto)) continue;
    ((porLocal[r.local] = porLocal[r.local] || {}))[r.producto] = Number(r.precio);
    (todos[r.producto] = todos[r.producto] || []).push(Number(r.precio));
  }
  return { porLocal, general: Object.fromEntries(Object.entries(todos).map(([k, v]) => [k, modo(v)])) };
}

// ---------- textos ----------
async function redactar(sem, por) {
  const ahora = new Date().toISOString();
  const { data } = await lector.redactarTextos(hechos(sem));
  for (const [kind, items, pref] of [['hallazgos', data.hallazgos, 'h'], ['conclusiones', data.conclusiones, 'c']]) {
    const cur = store.all().collections[kind][sem];
    if (cur && (cur.estado === 'aprobado' || cur.editado_por)) { log(`${kind}: ya ${cur.estado === 'aprobado' ? 'aprobados' : 'editados por una persona'}; no se reescriben.`, 'aviso'); continue; }
    const hist = ((cur && cur.historial) || []).slice(-40);
    hist.push({ accion: cur ? 'Reescrito por Claude' : 'Propuesto por Claude', at: ahora, por: null });
    store.setDoc(`${kind}/${sem}`, {
      aprobado_at: null, aprobado_por: null, editado_at: null, editado_por: null, estado: 'borrador', historial: hist,
      items: items.filter((t) => t && t.trim()).map((t, i) => ({ id: pref + (i + 1), texto: t.trim() })),
      propuesto_at: ahora, propuesto_por: 'Claude', solicitado_por: por || null,
    });
    log(`${kind}: borrador listo (${items.length}).`, 'ok');
  }
}

// ---------- proceso principal ----------
// Lectura de fotos en dos modos (LECTURA_MODO):
//   lote    → prepara todas las fotos, las envía a la Message Batches API (50% más barato), espera
//             el resultado (normalmente minutos; máximo 24 h) y lo aplica. El lote pendiente queda
//             guardado en data/lote-pendiente.json: si el servidor se reinicia, se retoma al partir.
//             Las fotos que Claude rechaza, que fallan o que expiran se reintentan en directo.
//   directo → una solicitud por foto con respuesta inmediata (precio normal).
const LOTE_FILE = () => path.join(store.DATA_DIR, 'lote-pendiente.json');
const LOTE_BYTES = Math.max(10, Number(process.env.LOTE_MB || 100)) * 1024 * 1024; // tamaño por lote (máx. API: 256 MB)
const ESPERA_MS = 60e3;
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const leerLote = () => { try { return JSON.parse(fs.readFileSync(LOTE_FILE(), 'utf8')); } catch { return null; } };
const guardarLote = (e) => { const f = LOTE_FILE(); fs.writeFileSync(f + '.tmp', JSON.stringify(e)); fs.renameSync(f + '.tmp', f); };
const borrarLote = () => { try { fs.unlinkSync(LOTE_FILE()); } catch {} };

function iniciar(datos, fn) {
  job = { id: crypto.randomBytes(6).toString('hex'), estado: 'corriendo', fin: null, total: 0, hechos: 0, nuevos: 0, errores: 0, log: [], ...datos };
  fn().catch((e) => { log('Error: ' + e.message, 'error'); job.estado = 'error'; }).finally(() => {
    if (job.estado === 'corriendo') job.estado = 'listo';
    job.fin = new Date().toISOString();
    try { fs.writeFileSync(ULTIMO(), JSON.stringify(job)); } catch {}
    registrarHistorial(job);
    const j = job; setTimeout(() => { if (job === j) job = null; }, 10 * 60e3).unref();
  });
  return job;
}

// ---------- historial de procesos (panel ejecutivo) ----------
const HIST = () => path.join(store.DATA_DIR, 'procesos.jsonl');
function registrarHistorial(j) {
  const dur = j.inicio && j.fin ? Math.round((new Date(j.fin) - new Date(j.inicio)) / 1000) : null;
  const fila = { id: j.id, carpeta: j.carpeta, semana: j.semana, por: j.por, inicio: j.inicio, fin: j.fin, estado: j.estado, modo: j.modo || null,
    modelo: lector.MODEL, fotos: j.total || 0, leidas: j.nuevos || 0, errores: j.errores || 0, duracion_s: dur, tokens: j.tokens || null };
  try { fs.appendFileSync(HIST(), JSON.stringify(fila) + '\n'); } catch (e) { console.error('[proceso] historial:', e.message); }
}
function historial(n = 60) {
  try { return fs.readFileSync(HIST(), 'utf8').trim().split('\n').filter(Boolean).slice(-n).map((l) => JSON.parse(l)); } catch { return []; }
}
function estadoCorto() { const e = job; return e ? { estado: e.estado, carpeta: e.carpeta, hechos: e.hechos, total: e.total, inicio: e.inicio } : null; }

// ---------- varias semanas seguidas (proceso quincenal a demanda) ----------
let colaPend = null;
function cola() { return colaPend; }
function procesarVarias({ carpetas, por }) {
  if ((job && job.estado === 'corriendo') || colaPend) { const e = new Error('Ya hay un proceso en curso.'); e.code = 'ocupado'; throw e; }
  for (const c of carpetas) if (!semanaDeCarpeta(c)) { const e = new Error(`No se reconoce la semana de la carpeta "${c}".`); e.code = 'carpeta'; throw e; }
  colaPend = { carpetas: [...carpetas], hechas: [], por, inicio: new Date().toISOString() };
  (async () => {
    try {
      while (colaPend.carpetas.length) {
        const c = colaPend.carpetas[0];
        try { await procesar({ carpeta: c, por }); } catch (e) { console.error(`[cola] ${c}: ${e.message}`); colaPend.hechas.push({ carpeta: c, estado: 'error', msg: e.message }); colaPend.carpetas.shift(); continue; }
        while (job && job.estado === 'corriendo') await dormir(3000);
        colaPend.hechas.push({ carpeta: c, estado: job ? job.estado : 'listo' }); colaPend.carpetas.shift();
      }
    } finally { const fin = colaPend; colaPend = null; console.log(`[cola] terminada: ${fin.hechas.map((h) => h.carpeta + ' ' + h.estado).join(', ')}`); }
  })();
  return colaPend;
}

async function procesar({ carpeta, reprocesar = false, soloTextos = false, por = 'automático' }) {
  if (job && job.estado === 'corriendo') { const e = new Error('Ya hay un proceso en curso.'); e.code = 'ocupado'; throw e; }
  if (leerLote()) { const j = reanudar(); if (j) { const e = new Error('Hay un lote de fotos pendiente en Claude; se retomó ese proceso. Vuelve a intentarlo cuando termine.'); e.code = 'ocupado'; throw e; } }
  const semana = semanaDeCarpeta(carpeta);
  if (!semana) { const e = new Error(`No se reconoce la semana en el nombre de la carpeta "${carpeta}". Usa el formato AAAA-MM-DD (lunes de la semana).`); e.code = 'carpeta'; throw e; }
  return iniciar({ carpeta, semana, por, inicio: new Date().toISOString() }, () => correr({ carpeta, semana, reprocesar, soloTextos, por }));
}

// Retoma un lote que quedó enviado (por ejemplo, tras reiniciar el servidor). Se llama al partir.
function reanudar() {
  const e = leerLote(); if (!e) return null;
  if (job && job.estado === 'corriendo') return job;
  return iniciar({ carpeta: e.carpeta, semana: e.semana, por: e.por, inicio: e.creado, modo: 'lote' }, async () => {
    log(`Se retoma el lote enviado el ${e.creado} (${e.lotes.length} lote(s), ${Object.keys(e.fotos).length} fotos).`, 'aviso');
    if (!lector.configurado()) throw new Error('Falta ANTHROPIC_API_KEY en .env.');
    const c = contexto(e.semana);
    job.total = Object.keys(e.fotos).length + e.duplicados.length;
    await esperarLotes(e.lotes);
    await aplicarLotes(c, e);
    await cerrar(c, e.carpeta, e.por);
  });
}

// Estado compartido de una semana mientras se leen sus fotos.
function contexto(semana, d = store.all().collections.semanas[semana] || { semana, cargado: null }) {
  d.fotos = d.fotos || []; d.registros = d.registros || [];
  d.fotos_tarragona = d.fotos_tarragona || []; d.registros_tarragona = d.registros_tarragona || []; d.avisos_carga = d.avisos_carga || []; d.registros_descartados = d.registros_descartados || [];
  const dd = semana.slice(8, 10);
  const sig = (arr, pref) => { let n = -1; for (const r of arr) { const m = /-(\d+)$/.exec(r.id || ''); if (m) n = Math.max(n, +m[1]); } return () => `${pref}${dd}-${String(++n).padStart(3, '0')}`; };
  return {
    d, semana,
    previas: indiceHashes(semana),
    enSemana: new Map([...d.fotos, ...d.fotos_tarragona].filter((f) => f.sha).map((f) => [f.sha, f])),
    idK: sig([...d.registros, ...d.registros_descartados], 's'), idT: sig(d.registros_tarragona, 't'),
    cat: catalogo(), eqs: [...equivalencias(), ...(((store.getDoc('equivalencias/kfc_tga') || {}).kfc_sin_par) || [])],
    tokens: { in: 0, out: 0, inLote: 0, outLote: 0 },
  };
}
function guardar(c, carpeta, por) {
  c.d.cargado = { at: new Date().toISOString(), origen: `SharePoint · ${sp.cfg.site}/${sp.cfg.folder}/${carpeta}`, por: `Claude (${lector.MODEL}) · solicitado por ${por}` };
  store.setDoc('semanas/' + c.semana, derivar(c.d));
}

async function correr({ carpeta, semana, reprocesar, soloTextos, por }) {
  const S = () => store.all().collections.semanas;
  if (soloTextos) {
    if (!S()[semana]) throw new Error('La semana aún no tiene fotos procesadas.');
    try { planilla.cargar({ log }); } catch (e) { log('Planilla de equivalencias: ' + e.message, 'error'); }
    log('Redactando hallazgos y conclusiones con Claude…'); await redactar(semana, por); return;
  }
  try { planilla.cargar({ log }); } catch (e) { log('Planilla de equivalencias: ' + e.message + ' Se usan las equivalencias actuales.', 'error'); }
  if (!sp.configurado()) throw new Error('Falta configurar la conexión a SharePoint (GRAPH_* en .env).');
  if (!lector.configurado()) throw new Error('Falta ANTHROPIC_API_KEY en .env.');

  log(`Leyendo carpeta "${carpeta}" en SharePoint…`);
  const rev = await revisar(carpeta);
  let d = S()[semana];
  if (!d || reprocesar) {
    if (d && reprocesar) log('Reproceso completo: se reemplazan las lecturas de la semana. Las correcciones guardadas pueden quedar sin efecto.', 'aviso');
    d = { semana, carpeta, cargado: null, fotos: [], registros: [], registros_descartados: [], fotos_tarragona: [], registros_tarragona: [], avisos_carga: [] };
  }
  d.carpeta = carpeta; d.avisos_carga = [];
  const c = contexto(semana, d);
  const hechosIds = new Set([...d.fotos, ...d.fotos_tarragona].map((f) => f.sp_id));
  const pend = rev.filas.filter((f) => !f.error && !hechosIds.has(f.id));
  for (const f of rev.filas.filter((x) => x.error)) d.avisos_carga.push({ archivo: f.ruta, motivo: f.error });
  for (const f of rev.filas.filter((x) => !x.error && x.avisos.length)) d.avisos_carga.push({ archivo: f.ruta, motivo: f.avisos.join(' ') });
  job.total = pend.length;
  job.modo = lector.MODO_LOTE ? 'lote' : 'directo';
  log(`${rev.total} archivos en la carpeta; ${pend.length} fotos nuevas por leer (modo ${job.modo}).`);
  if (!pend.length) { store.setDoc('semanas/' + semana, derivar(d)); log('No hay fotos nuevas.', 'ok'); return; }

  if (lector.MODO_LOTE) {
    const e = await enviarLotes(c, pend, carpeta, por);
    if (e.lotes.length) await esperarLotes(e.lotes);
    await aplicarLotes(c, e);
  } else {
    const cola = [...pend];
    await Promise.all(Array.from({ length: Math.min(PARALELO, cola.length) }, async () => { while (cola.length) await directa(c, cola.shift(), carpeta, por); }));
  }
  await cerrar(c, carpeta, por);
}

// Resumen, vínculo con la planilla y borradores de textos (igual en ambos modos).
async function cerrar(c, carpeta, por) {
  guardar(c, carpeta, por);
  job.nuevos = job.hechos - job.errores;
  const t = c.tokens;
  const det = t.inLote ? ` (en lote, con 50% de descuento: ${t.inLote.toLocaleString('es-CL')} + ${t.outLote.toLocaleString('es-CL')})` : '';
  log(`Lectura terminada: ${job.nuevos} fotos procesadas, ${job.errores} con error. Tokens: ${t.in.toLocaleString('es-CL')} de entrada, ${t.out.toLocaleString('es-CL')} de salida${det}.`, 'ok');
  job.tokens = t;
  const nv = planilla.vincular(c.d.registros, { semana: c.semana, log });
  if (nv) { log(`${nv} producto(s) KFC vinculados a la planilla de combos.`, 'ok'); store.setDoc('semanas/' + c.semana, derivar(c.d)); }
  log('Redactando borradores de hallazgos y conclusiones…');
  try { await redactar(c.semana, por); } catch (e) { log('No se pudieron redactar los textos: ' + e.message, 'error'); }
}

// Descarga y prepara una foto. Devuelve null si es idéntica a una de otra semana (se registra sin leer).
async function descargar(c, f) {
  const local = f.local || 'Sin identificar';
  const buf = await sp.descargar({ id: f.id, nombre: f.archivo, tipo: '' });
  const h = sha(buf);
  const prep = await lector.prepararFoto(buf);
  const assetId = sha(prep.dashboard).slice(0, 32);
  const url = store.saveBlob(assetId, prep.dashboard);
  const base = { carpeta: f.carpetaLocal || local, foto: f.ruta, ruta: f.ruta, local, asset_id: assetId, url, sha: h, sp_id: f.id, subido_por: f.subidoPor || '' };
  if (c.previas.has(h)) {
    const o = c.previas.get(h);
    const reg = { ...base, legibilidad: 'regular', marcas: f.marca ? [f.marca] : [], nota: `Foto idéntica a una de la semana del ${o.semana} (otro nombre de archivo).`, repetida_de: o, tipo: f.tipo || 'Menú' };
    (f.marca === 'Tarragona' ? c.d.fotos_tarragona : c.d.fotos).push(reg);
    log(`${f.ruta}: replicada de la semana ${o.semana}; no se lee.`, 'aviso');
    return null;
  }
  return { base, h, prep };
}

// Registra la lectura de Claude de una foto en el documento de la semana.
function aplicar(c, f, base, h, x) {
  const { d } = c;
  const marca = f.marca || x.marca || 'KFC';
  const esTga = /tarragona/i.test(marca);
  const nota = [x.nota, f.marca && x.marca && f.marca.toLowerCase() !== x.marca.toLowerCase() ? `Ojo: el nombre dice ${f.marca} y Claude ve ${x.marca}.` : ''].filter(Boolean).join(' ');
  const reg = { ...base, legibilidad: x.legibilidad, marcas: x.marcas_vistas.length ? x.marcas_vistas : [marca], nota, tipo: f.tipo || x.tipo };
  if (c.enSemana.has(h)) reg.duplicada_de = c.enSemana.get(h).foto; else c.enSemana.set(h, reg);
  (esTga ? d.fotos_tarragona : d.fotos).push(reg);
  if (!reg.duplicada_de) for (const p of x.precios) {
    if (!(p.precio > 0)) continue;
    const r = {
      carpeta: base.carpeta, categoria: p.categoria, condicion: p.condicion, condicion_original: p.condicion_original, confianza: p.confianza,
      descripcion: p.descripcion, descuento_pct: p.descuento_pct, es_promo: p.es_promo, foto: f.ruta, id: esTga ? c.idT() : c.idK(), local: base.local,
      marca: esTga ? 'Tarragona' : marca, nota: p.nota, precio: p.precio, precio_antes: p.precio_antes, producto: p.producto,
      producto_original: p.producto_original, ref_planilla: p.ref_planilla || '', seccion: p.seccion, soporte: p.soporte, tipo_promo: p.tipo_promo,
    };
    if (esTga) d.registros_tarragona.push(r); else clasificar(d, r);
  }
  log(`${f.ruta}: ${esTga ? 'Tarragona' : marca} · ${x.tipo} · ${x.precios.length} precios (${x.legibilidad}).`, 'ok');
}

function fallo(c, f, e) {
  job.errores++; c.d.avisos_carga.push({ archivo: f.ruta, motivo: 'No se pudo procesar: ' + e.message });
  log(`${f.ruta}: ${e.message}`, 'error');
}

// Modo directo: una foto, una solicitud, respuesta inmediata.
async function directa(c, f, carpeta, por) {
  try {
    const r = await descargar(c, f); if (!r) return;
    const { data: x, usage } = await lector.leerFoto({ imagenes: r.prep.imagenes, local: r.base.local, marcaNombre: f.marca, tipoNombre: f.tipo, catalogo: c.cat, equivalencias: c.eqs });
    c.tokens.in += usage.input_tokens || 0; c.tokens.out += usage.output_tokens || 0;
    aplicar(c, f, r.base, r.h, x);
  } catch (e) { fallo(c, f, e); } finally { job.hechos++; guardar(c, carpeta, por); }
}

// Modo lote, paso 1: descarga y prepara las fotos y las envía en uno o más lotes (tope LOTE_MB c/u).
// Las fotos idénticas dentro de la misma semana no se envían: copian la lectura de la original.
async function enviarLotes(c, pend, carpeta, por) {
  const e = { carpeta, semana: c.semana, por, creado: new Date().toISOString(), lotes: [], fotos: {}, duplicados: [] };
  const pendSha = new Map();
  let reqs = [], bytes = 0, n = 0;
  const enviar = async () => {
    if (!reqs.length) return;
    const b = await lector.crearLote(reqs);
    e.lotes.push(b.id); guardarLote(e);
    log(`Lote enviado a Claude: ${reqs.length} fotos (${b.id}).`, 'ok');
    reqs = []; bytes = 0;
  };
  log('Descargando y preparando fotos…');
  for (const f of pend) {
    try {
      const r = await descargar(c, f);
      if (!r) { job.hechos++; continue; }
      if (c.enSemana.has(r.h) || pendSha.has(r.h)) {
        e.duplicados.push({ f, base: r.base, h: r.h });
        log(`${f.ruta}: idéntica a otra foto de esta semana; no se envía.`, 'aviso');
        continue;
      }
      const cid = 'f' + (++n);
      const params = lector.paramsFoto({ imagenes: r.prep.imagenes, local: r.base.local, marcaNombre: f.marca, tipoNombre: f.tipo, catalogo: c.cat, equivalencias: c.eqs });
      const tam = Math.ceil(r.prep.imagenes.reduce((s, b) => s + b.length, 0) * 4 / 3) + 64 * 1024;
      if (bytes + tam > LOTE_BYTES) await enviar();
      e.fotos[cid] = { f, base: r.base, h: r.h }; pendSha.set(r.h, cid);
      reqs.push({ custom_id: cid, params }); bytes += tam;
    } catch (err) { fallo(c, f, err); job.hechos++; }
  }
  await enviar();
  guardarLote(e);
  guardar(c, carpeta, por); // fotos replicadas y avisos quedan guardados mientras se espera
  return e;
}

// Modo lote, paso 2: espera a que todos los lotes terminen (consulta cada minuto).
async function esperarLotes(ids) {
  log(`Esperando a Claude (${ids.length} lote(s)). Normalmente tarda minutos; como máximo 24 horas.`);
  let ultimoAviso = Date.now(), fallas = 0;
  for (;;) {
    try {
      const st = await Promise.all(ids.map((id) => lector.estadoLote(id)));
      fallas = 0;
      const k = { processing: 0, succeeded: 0, errored: 0, canceled: 0, expired: 0 };
      for (const b of st) for (const x of Object.keys(k)) k[x] += b.request_counts[x] || 0;
      job.lote = { ids, ...k };
      if (st.every((b) => b.processing_status === 'ended')) { log(`Lotes terminados: ${k.succeeded} leídas, ${k.errored + k.expired + k.canceled} con problema.`, 'ok'); return; }
      if (Date.now() - ultimoAviso > 10 * 60e3) { log(`Claude sigue leyendo: ${k.succeeded} de ${k.processing + k.succeeded + k.errored + k.expired + k.canceled} listas.`); ultimoAviso = Date.now(); }
    } catch (err) {
      if (++fallas >= 30) throw new Error('No se pudo consultar el lote en 30 intentos: ' + err.message + ' (el lote sigue guardado y se retoma al reiniciar o al procesar de nuevo).');
      log('No se pudo consultar el lote (se reintenta): ' + err.message, 'aviso');
    }
    await dormir(ESPERA_MS);
  }
}

// Modo lote, paso 3: aplica los resultados. Lo que Claude rechazó, falló o expiró se reintenta en directo.
async function aplicarLotes(c, e) {
  const pendientes = new Map(Object.entries(e.fotos));
  const reintentar = [];
  for (const id of e.lotes) {
    for await (const r of lector.resultadosLote(id)) {
      const p = pendientes.get(r.custom_id); if (!p) continue;
      pendientes.delete(r.custom_id);
      if (r.result.type !== 'succeeded') {
        const motivo = r.result.type === 'errored' ? `error (${(r.result.error && r.result.error.error && r.result.error.error.type) || 'desconocido'})` : r.result.type;
        reintentar.push({ p, motivo }); continue;
      }
      try {
        const { data: x, usage } = lector.interpretar(r.result.message);
        for (const k of ['in', 'inLote']) c.tokens[k] += usage.input_tokens || 0;
        for (const k of ['out', 'outLote']) c.tokens[k] += usage.output_tokens || 0;
        aplicar(c, p.f, p.base, p.h, x);
        job.hechos++;
      } catch (err) { reintentar.push({ p, motivo: err.message }); }
    }
  }
  for (const p of pendientes.values()) reintentar.push({ p, motivo: 'sin resultado en el lote' });

  // Fotos idénticas dentro de la semana: copian la lectura de la original, sin volver a leer.
  for (const { f, base, h } of e.duplicados) {
    const o = c.enSemana.get(h);
    if (!o) { reintentar.push({ p: { f, base, h }, motivo: 'la foto original no se pudo leer' }); continue; }
    const reg = { ...base, legibilidad: o.legibilidad, marcas: o.marcas, nota: `Foto idéntica a ${o.foto}.`, tipo: o.tipo, duplicada_de: o.foto };
    (c.d.fotos_tarragona.includes(o) ? c.d.fotos_tarragona : c.d.fotos).push(reg);
    job.hechos++;
  }
  guardar(c, e.carpeta, e.por);
  borrarLote();

  if (reintentar.length) {
    log(`${reintentar.length} foto(s) se reintentan en directo (precio normal): ${reintentar.map((x) => `${x.p.f.ruta} → ${x.motivo}`).join(' · ')}`, 'aviso');
    for (const { p } of reintentar) await directa(c, p.f, e.carpeta, e.por);
  }
}

// ---------- eliminar una semana completa (para volver a cargarla desde cero) ----------
// Borra lecturas, fotos, hallazgos, conclusiones (el informe) y correcciones de la semana.
// Antes deja respaldo: db.json completo en data/respaldos y las imágenes que solo usaba esa semana
// se MUEVEN (no se borran) a data/respaldos/blobs-<semana>-<fecha>/.
const SEM_RE = /^\d{4}-\d{2}-\d{2}$/;
function usoBlobs(excepto) {
  const usados = new Set();
  for (const [s, d] of Object.entries(store.all().collections.semanas)) {
    if (s === excepto) continue;
    for (const f of [...(d.fotos || []), ...(d.fotos_tarragona || [])]) if (f.asset_id) usados.add(f.asset_id);
    for (const m of JSON.stringify(d).matchAll(/\/_blob\/([0-9a-f]{32})/g)) usados.add(m[1]);
  }
  return usados;
}
function resumenSemana(semana) {
  const db = store.all(); const d = db.collections.semanas[semana];
  if (!d) return null;
  const fotos = [...(d.fotos || []), ...(d.fotos_tarragona || [])];
  const otras = []; // fotos de otras semanas marcadas como copia de una foto de esta semana
  for (const [s, x] of Object.entries(db.collections.semanas)) if (s !== semana) for (const f of [...(x.fotos || []), ...(x.fotos_tarragona || [])]) if (f.repetida_de && f.repetida_de.semana === semana) otras.push(s);
  const rep = {}; for (const f of fotos) if (f.repetida_de) rep[f.repetida_de.semana] = (rep[f.repetida_de.semana] || 0) + 1;
  const h = db.collections.hallazgos[semana]; const c = db.collections.conclusiones[semana];
  return {
    semana, carpeta: d.carpeta, cargado: d.cargado && d.cargado.at,
    fotos: fotos.length, locales: new Set(fotos.map((f) => f.local)).size,
    registros: (d.registros || []).length + (d.registros_tarragona || []).length, descartados: (d.registros_descartados || []).length,
    replicadas_de: rep, // esta semana tiene fotos idénticas a las de esas semanas (no se leyeron)
    copiada_en: otras.reduce((a, s) => ((a[s] = (a[s] || 0) + 1), a), {}),
    correcciones: Object.values(db.collections.correcciones).filter((x) => x.semana === semana).length,
    hallazgos: h ? h.estado : null, conclusiones: c ? c.estado : null,
  };
}
function semanasCargadas() {
  return Object.keys(store.all().collections.semanas).sort().reverse().map(resumenSemana);
}
function eliminarSemana(semana, por) {
  if (!SEM_RE.test(String(semana))) { const e = new Error('Semana no válida.'); e.code = 'invalid_argument'; throw e; }
  if ((job && job.estado === 'corriendo') || colaPend || leerLote()) { const e = new Error('Hay un proceso en curso. Espera a que termine para eliminar la semana.'); e.code = 'ocupado'; throw e; }
  const resumen = resumenSemana(semana);
  if (!resumen) { const e = new Error(`La semana ${semana} no está cargada.`); e.code = 'not_found'; throw e; }
  const db = store.all(); const d = db.collections.semanas[semana];
  const ts = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 13);
  const dirResp = path.join(store.DATA_DIR, 'respaldos');
  fs.mkdirSync(dirResp, { recursive: true });
  const respaldo = `db-antes-eliminar-${semana}-${ts}.json`;
  fs.copyFileSync(path.join(store.DATA_DIR, 'db.json'), path.join(dirResp, respaldo));
  // Imágenes que ninguna otra semana usa: se mueven al respaldo.
  const usados = usoBlobs(semana);
  const propios = new Set([...(d.fotos || []), ...(d.fotos_tarragona || [])].map((f) => f.asset_id).filter((id) => id && !usados.has(id)));
  const dirBlobs = path.join(dirResp, `blobs-${semana}-${ts}`);
  let movidas = 0;
  for (const id of propios) {
    const f = store.blobPath(id); if (!f || !fs.existsSync(f)) continue;
    fs.mkdirSync(dirBlobs, { recursive: true });
    try { fs.renameSync(f, path.join(dirBlobs, id + '.jpg')); movidas++; } catch (e) { console.error('[eliminar] imagen', id, e.message); }
  }
  delete db.collections.semanas[semana];
  delete db.collections.hallazgos[semana];
  delete db.collections.conclusiones[semana];
  for (const [id, c] of Object.entries(db.collections.correcciones)) if (c.semana === semana) delete db.collections.correcciones[id];
  store.save();
  const r = { ...resumen, respaldo: 'data/respaldos/' + respaldo, imagenes_movidas: movidas, carpeta_imagenes: movidas ? `data/respaldos/blobs-${semana}-${ts}` : null, por, at: new Date().toISOString() };
  console.log(`[eliminar] semana ${semana} eliminada por ${por}: ${resumen.fotos} fotos, ${resumen.registros} registros, ${resumen.correcciones} correcciones. Respaldo ${respaldo}`);
  return r;
}

module.exports = { estado, estadoCorto, historial, cola, procesarVarias, revisar, procesar, reanudar, tarragonaFotos, hechos, menuPrecio, derivar, resumenSemana, semanasCargadas, eliminarSemana };
