// Interpreta nombres de carpetas y archivos de SharePoint:
//   carpeta de semana:  2026-11-09   |  Semana 9 Noviembre  |  Semana 09-11-2026
//   archivo:            <marca>_<local>[_<tipo>][_<n>].jpg   ej. kfc_liderpuentealto_menu_1.jpg
//   o por carpetas:     <semana>/<local>/<marca>/foto.jpg     ej. 2026-11-09/Lider Puente Alto/kfc/IMG_1234.jpg
'use strict';

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const slug = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Marcas reconocidas en el nombre. Tarragona es la marca propia; el resto, competencia.
const MARCAS = {
  kfc: 'KFC',
  tarra: 'Tarragona', tarragona: 'Tarragona', tga: 'Tarragona', tg: 'Tarragona',
  mcdonalds: "McDonald's", mcd: "McDonald's", popeyes: 'Popeyes', juanmaestro: 'Juan Maestro', doggis: 'Doggis', burgerking: 'Burger King', bk: 'Burger King', wendys: "Wendy's",
};
const TIPOS = {
  menu: 'Menú', menuboard: 'Menú', tv: 'Menú', pantalla: 'Menú', carta: 'Menú',
  lienzo: 'Lienzo', panel: 'Lienzo',
  promo: 'Promoción', promocion: 'Promoción', afiche: 'Promoción',
  totem: 'Tótem', kiosko: 'Tótem', autoservicio: 'Tótem',
};
const EXT_FOTO = /\.(jpe?g|png|webp|heic|heif)$/i;

const lunes = (d) => { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); const w = (x.getUTCDay() + 6) % 7; x.setUTCDate(x.getUTCDate() - w); return x.toISOString().slice(0, 10); };

// Devuelve la semana (lunes, AAAA-MM-DD) a partir del nombre de la carpeta, o null.
function semanaDeCarpeta(nombre, hoy = new Date()) {
  const s = String(nombre || '');
  let m = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return lunes(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])));
  m = /(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(s);
  if (m) return lunes(new Date(Date.UTC(+m[3], +m[2] - 1, +m[1])));
  const t = slug(s.replace(/\d+/g, (x) => ' ' + x + ' ')); // "semana9noviembre2026"
  m = /(\d{1,2})(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)(\d{4})?/.exec(t);
  if (m) {
    const mes = MESES.indexOf(m[2]); let anio = m[3] ? +m[3] : hoy.getUTCFullYear();
    let d = new Date(Date.UTC(anio, mes, +m[1]));
    if (!m[3] && d - hoy > 45 * 864e5) d = new Date(Date.UTC(anio - 1, mes, +m[1])); // "Semana 29 Diciembre" vista en enero
    return lunes(d);
  }
  return null;
}

// Índice de locales del maestro: nombre, alias de carpeta e IDK.
function indiceLocales(maestro) {
  const idx = new Map();
  for (const l of maestro || []) {
    for (const k of [l.local, ...(l.carpetas || [])]) if (k) idx.set(slug(k), l.local);
    if (l.idk) idx.set(slug(l.idk), l.local);
  }
  return idx;
}
function buscarLocal(cand, idx) {
  const s = slug(cand); if (!s || s.length < 3) return null;
  if (idx.has(s)) return { local: idx.get(s), exacto: true };
  const parecidos = [...new Set([...idx.entries()].filter(([k]) => k.includes(s) || s.includes(k)).map(([, v]) => v))];
  return parecidos.length === 1 ? { local: parecidos[0], exacto: false } : null;
}

// Interpreta la ruta de un archivo (relativa a la carpeta de la semana).
function interpretar(ruta, idx) {
  const partes = ruta.split('/');
  const archivo = partes.pop();
  const r = { ruta, archivo, marca: null, local: null, tipo: null, avisos: [], error: null };
  if (!EXT_FOTO.test(archivo)) { r.error = 'No es una foto (se aceptan .jpg, .png, .webp y .heic).'; return r; }
  const base = archivo.replace(/\.[^.]+$/, '');
  const trozos = base.split('_').map((x) => x.trim()).filter(Boolean);
  const resto = [];
  for (const t of trozos) {
    const s = slug(t);
    if (!r.marca && MARCAS[s]) r.marca = MARCAS[s];
    else if (!r.tipo && TIPOS[s]) r.tipo = TIPOS[s];
    else if (/^\d+$/.test(s)) continue; // correlativo, número de pantalla o marca de hora (ej. 143205)
    else resto.push(t);
  }
  // carpetas intermedias: pueden indicar el local y/o la marca
  for (const c of partes) {
    const s = slug(c);
    if (MARCAS[s]) { if (!r.marca) r.marca = MARCAS[s]; continue; }
    if (TIPOS[s]) { if (!r.tipo) r.tipo = TIPOS[s]; continue; }
    if (!r.local) { const b = buscarLocal(c, idx); if (b) { r.local = b.local; if (!b.exacto) r.avisos.push(`Carpeta "${c}" asignada a ${b.local} por parecido.`); } }
  }
  if (!r.local && resto.length) {
    const b = buscarLocal(resto.join(''), idx) || resto.map((x) => buscarLocal(x, idx)).find(Boolean);
    if (b) { r.local = b.local; if (!b.exacto) r.avisos.push(`"${resto.join('_')}" asignado a ${b.local} por parecido.`); }
  }
  if (!r.local) r.avisos.push('No se reconoce el local: queda como "Sin identificar".');
  if (!r.marca) r.avisos.push('El nombre no indica la marca: Claude la identificará en la foto.');
  return r;
}

// ---------- estructura por local: <Local>/<Año>/<Mes>/<Semana>/foto.jpg ----------
// Marketing recibe las fotos por WhatsApp y las guarda en la carpeta del local.
// El local sale SIEMPRE de la carpeta raíz (primer nivel); la semana, de año + mes + semana.
const MESES_CORTOS = { ene: 0, feb: 1, mar: 2, abr: 3, may: 4, jun: 5, jul: 6, ago: 7, sep: 8, set: 8, oct: 9, nov: 10, dic: 11 };
const iso = (d) => d.toISOString().slice(0, 10);
const sumarDias = (s, n) => iso(new Date(Date.parse(s + 'T00:00:00Z') + n * 864e5));

function anioDeCarpeta(nombre) { const m = /(20\d{2})/.exec(String(nombre || '')); return m ? +m[1] : null; }
// "11", "11 Noviembre", "11-Noviembre", "Noviembre", "Nov 2026" → 0..11
function mesDeCarpeta(nombre) {
  const s = String(nombre || '').trim();
  const n = /^(\d{1,2})(?!\d)/.exec(s); if (n && +n[1] >= 1 && +n[1] <= 12) return +n[1] - 1;
  const t = slug(s.replace(/\d+/g, ' '));
  const largo = MESES.findIndex((m) => t.includes(m)); if (largo >= 0) return largo;
  const corto = Object.keys(MESES_CORTOS).find((k) => t.startsWith(k)); return corto ? MESES_CORTOS[corto] : null;
}
// Semana N del mes (semanas de lunes a domingo). Regla SEMANA_N:
//   jueves (por defecto): la semana 1 es la primera cuyo jueves cae en el mes (la semana es del mes donde tiene más días).
//   contiene_dia_1: la semana 1 es la que contiene el día 1.     primer_lunes: la semana 1 empieza el primer lunes del mes.
function lunesSemanaN(anio, mes, n, regla = process.env.SEMANA_N || 'jueves') {
  const uno = iso(new Date(Date.UTC(anio, mes, 1)));
  let base = lunes(new Date(uno + 'T00:00:00Z'));
  if (regla === 'primer_lunes' && base < uno) base = sumarDias(base, 7);
  if (regla === 'jueves' && sumarDias(base, 3) < uno) base = sumarDias(base, 7);
  return sumarDias(base, 7 * (n - 1));
}
// Carpeta de semana dentro de Año/Mes. Acepta: fecha completa ("2026-11-16", "16-11-2026"),
// rango o día ("16 al 22", "16-22", "Semana 16-11") y número de semana ("Semana 3", "S3", "3").
function semanaDeCarpetaMes(nombre, anio, mes) {
  const s = String(nombre || '');
  const completa = semanaDeCarpeta(s); if (completa && /\d{4}/.test(s)) return { semana: completa, como: 'fecha' };
  if (anio == null || mes == null) return null;
  // "16-11" / "16/11": día 16 del mes 11 (o del mes anterior, si la semana empezó el mes anterior)
  const dm = /(\d{1,2})\s*[/.-]\s*(\d{1,2})(?!\d)/.exec(s);
  if (dm) {
    const m2 = +dm[2] - 1;
    if (m2 === mes || m2 === (mes + 11) % 12) return { semana: lunes(new Date(Date.UTC(m2 === 11 && mes === 0 ? anio - 1 : anio, m2, +dm[1]))), como: 'dia' };
  }
  // "Semana 3", "Sem 3", "S3", o solo "3" (1 a 6) = número de semana del mes
  const sn = /^\s*(?:s(?:em(?:ana)?)?\.?\s*)?(\d)\b/i.exec(s);
  if (sn && +sn[1] >= 1 && +sn[1] <= 6) return { semana: lunesSemanaN(anio, mes, +sn[1]), como: 'numero' };
  // "16 al 22", "16-22", "Semana del 16": primer número = día del mes
  const d = /(\d{1,2})/.exec(s);
  if (d && +d[1] >= 1 && +d[1] <= 31) return { semana: lunes(new Date(Date.UTC(anio, mes, +d[1]))), como: 'dia' };
  return null;
}
// Fecha en el nombre que pone WhatsApp: IMG-20261116-WA0012.jpg / WhatsApp Image 2026-11-16 at 12.30.05.jpeg
function fechaDeArchivo(nombre) {
  const s = String(nombre || '');
  let m = /(?:^|\D)(20\d{2})(\d{2})(\d{2})(?:\D|$)/.exec(s) || /(20\d{2})-(\d{2})-(\d{2})/.exec(s);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return isNaN(d) || d.getUTCMonth() !== +m[2] - 1 ? null : iso(d);
}

// Interpreta un archivo de la estructura por local. `ruta` = "<Local>/<Año>/<Mes>/<Semana>/archivo".
// El local sale solo del primer nivel; marca y tipo pueden venir en el nombre (si no, Claude los ve en la foto).
function interpretarPorLocal(ruta, idx) {
  const partes = ruta.split('/');
  const archivo = partes.pop();
  const raiz = partes[0] || '';
  const r = { ruta, archivo, carpetaLocal: raiz, marca: null, local: null, tipo: null, avisos: [], error: null };
  if (!EXT_FOTO.test(archivo)) { r.error = 'No es una foto (se aceptan .jpg, .png, .webp y .heic).'; return r; }
  const b = buscarLocal(raiz, idx);
  if (b) { r.local = b.local; if (!b.exacto) r.avisos.push(`Carpeta "${raiz}" asignada a ${b.local} por parecido: agregar el alias para confirmarlo.`); }
  else r.avisos.push(`La carpeta "${raiz}" no corresponde a ningún local del maestro: queda como "Sin identificar" (agregar alias).`);
  for (const t of archivo.replace(/\.[^.]+$/, '').split(/[_\s-]+/)) {
    const s = slug(t);
    if (!r.marca && MARCAS[s]) r.marca = MARCAS[s];
    else if (!r.tipo && TIPOS[s]) r.tipo = TIPOS[s];
  }
  for (const c of partes.slice(1)) { const s = slug(c); if (!r.marca && MARCAS[s]) r.marca = MARCAS[s]; if (!r.tipo && TIPOS[s]) r.tipo = TIPOS[s]; }
  return r;
}

module.exports = { slug, MARCAS, TIPOS, semanaDeCarpeta, indiceLocales, buscarLocal, interpretar, interpretarPorLocal, lunes, anioDeCarpeta, mesDeCarpeta, semanaDeCarpetaMes, lunesSemanaN, fechaDeArchivo, sumarDias };
