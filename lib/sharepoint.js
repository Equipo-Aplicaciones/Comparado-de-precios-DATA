// Acceso de solo lectura a la biblioteca de SharePoint mediante Microsoft Graph
// (flujo client credentials de una aplicación registrada en Entra ID).
'use strict';

const cfg = {
  tenant: process.env.GRAPH_TENANT_ID || '',
  clientId: process.env.GRAPH_CLIENT_ID || '',
  secret: process.env.GRAPH_CLIENT_SECRET || '',
  host: process.env.SP_HOSTNAME || 'tarragonachile.sharepoint.com',
  site: process.env.SP_SITE_PATH || '/sites/Menu_tiendas',
  library: process.env.SP_LIBRARY || '',          // vacío = biblioteca "Documentos" por defecto (URL .../Documentos compartidos)
  // Carpeta dentro de la biblioteca donde están las carpetas de los locales. Vacío = raíz de la biblioteca.
  folder: (process.env.SP_FOLDER != null ? process.env.SP_FOLDER : 'Monitoreo de Precios').replace(/^\/+|\/+$/g, ''),
};
const configurado = () => !!(cfg.tenant && cfg.clientId && cfg.secret);
const G = 'https://graph.microsoft.com/v1.0';

let tok = null, tokExp = 0, driveId = null;
async function token() {
  if (tok && Date.now() < tokExp - 60e3) return tok;
  const r = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(cfg.tenant)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: cfg.clientId, client_secret: cfg.secret, scope: 'https://graph.microsoft.com/.default' }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('No se pudo autenticar con Microsoft Graph: ' + (j.error_description || j.error || r.status));
  tok = j.access_token; tokExp = Date.now() + (j.expires_in || 3600) * 1000;
  return tok;
}
async function get(url, { raw = false } = {}) {
  for (let intento = 0; intento < 4; intento++) {
    const r = await fetch(url.startsWith('http') ? url : G + url, { headers: { authorization: 'Bearer ' + await token() } });
    if (r.status === 429 || r.status >= 500) { const s = Number(r.headers.get('retry-after')) || 2 ** intento; await new Promise((ok) => setTimeout(ok, s * 1000)); continue; }
    if (!r.ok) { const j = await r.json().catch(() => ({})); const e = new Error(`Graph ${r.status}: ${(j.error && j.error.message) || r.statusText}`); e.status = r.status; throw e; }
    return raw ? Buffer.from(await r.arrayBuffer()) : r.json();
  }
  throw new Error('Graph no respondió después de varios intentos.');
}
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');

async function drive() {
  if (driveId) return driveId;
  const site = await get(`/sites/${cfg.host}:${cfg.site}`);
  const { value } = await get(`/sites/${site.id}/drives`);
  const nombres = cfg.library ? [cfg.library] : ['Documentos', 'Documentos compartidos', 'Documents', 'Shared Documents'];
  // Se compara con el nombre visible y con el final de la URL (la biblioteca "Documentos" tiene URL ".../Documentos compartidos").
  const finUrl = (x) => decodeURIComponent(String(x.webUrl || '')).split('/').pop().toLowerCase();
  const d = value.find((x) => nombres.some((n) => n.toLowerCase() === String(x.name).toLowerCase() || n.toLowerCase() === finUrl(x))) || (!cfg.library && value[0]);
  if (!d) throw new Error(`No se encontró la biblioteca "${cfg.library}" en ${cfg.site}. Disponibles: ${value.map((x) => x.name).join(', ')}`);
  driveId = d.id;
  return driveId;
}
// Ruta dentro de la biblioteca (sin partes vacías: SP_FOLDER puede ser la raíz).
const R = (...p) => p.filter(Boolean).join('/');
async function children(itemPath) {
  const d = await drive(); const out = [];
  const sel = '$top=200&$select=id,name,size,file,folder,webUrl,createdDateTime,lastModifiedDateTime,createdBy';
  let url = itemPath ? `/drives/${d}/root:/${enc(itemPath)}:/children?${sel}` : `/drives/${d}/root/children?${sel}`;
  while (url) { const j = await get(url); out.push(...j.value); url = j['@odata.nextLink'] || null; }
  return out;
}

// ---------- estructura por local ----------
//   <SP_FOLDER>/<Local>/<Año>/<Mes>/<Semana>/foto.jpg
// No existe una carpeta por semana común a todos los locales: la "semana" (lunes AAAA-MM-DD) se arma
// juntando las carpetas de semana de cada local. Solo se recorren los últimos SP_MESES meses.
const N = require('./nombres');
const MESES_ATRAS = Math.max(1, Number(process.env.SP_MESES || 3));
const archivoDe = (it, ruta) => ({ id: it.id, nombre: it.name, ruta, tamano: it.size, tipo: (it.file.mimeType || '').toLowerCase(), url: it.webUrl, creado: it.createdDateTime, subidoPor: it.createdBy && it.createdBy.user ? it.createdBy.user.displayName : '' });
async function enParalelo(items, fn, n = 6) {
  const out = []; const cola = items.map((x, i) => [x, i]);
  await Promise.all(Array.from({ length: Math.min(n, cola.length) }, async () => { while (cola.length) { const [x, i] = cola.shift(); out[i] = await fn(x); } }));
  return out;
}
const claveMes = (a, m) => a * 12 + m;

// Recorre la estructura. `filtroMes(anio, mes)` decide qué meses abrir. Devuelve, por cada carpeta de semana
// (o mes sin carpetas de semana), { local, anio, mes, nombre, ruta, semana, como, archivos[] (solo si conArchivos) }.
async function recorrer({ filtroMes, conArchivos = false }) {
  const locales = (await children(cfg.folder)).filter((x) => x.folder);
  const out = []; const sueltos = [];
  await enParalelo(locales, async (loc) => {
    const anios = (await children(R(cfg.folder, loc.name))).filter((x) => x.folder && N.anioDeCarpeta(x.name));
    for (const a of anios) {
      const anio = N.anioDeCarpeta(a.name);
      const meses = (await children(R(cfg.folder, loc.name, a.name))).filter((x) => x.folder && N.mesDeCarpeta(x.name) != null && filtroMes(anio, N.mesDeCarpeta(x.name)));
      for (const m of meses) {
        const mes = N.mesDeCarpeta(m.name);
        const base = `${loc.name}/${a.name}/${m.name}`;
        const hijos = await children(R(cfg.folder, base));
        for (const w of hijos.filter((x) => x.folder)) {
          const s = N.semanaDeCarpetaMes(w.name, anio, mes);
          const reg = { local: loc.name, anio, mes, nombre: w.name, ruta: `${base}/${w.name}`, semana: s && s.semana, como: s && s.como, cantidad: w.folder.childCount };
          if (conArchivos && s) {
            reg.archivos = [];
            const walk = async (rel, nivel) => {
              for (const it of await children(R(cfg.folder, rel))) {
                if (it.folder && nivel < 2) await walk(`${rel}/${it.name}`, nivel + 1);
                else if (it.file) reg.archivos.push(archivoDe(it, `${rel}/${it.name}`));
              }
            };
            await walk(reg.ruta, 0);
          }
          out.push(reg);
        }
        // Fotos guardadas directo en la carpeta del mes (sin carpeta de semana): semana por la fecha del nombre de WhatsApp.
        const fotos = hijos.filter((x) => x.file);
        if (fotos.length) sueltos.push({ local: loc.name, anio, mes, ruta: base, fotos });
      }
    }
  });
  return { semanas: out, sueltos };
}

// Para el selector del dashboard: una "carpeta" virtual por semana (nombre = lunes AAAA-MM-DD).
let cacheLista = null;
async function carpetasSemana() {
  if (cacheLista && Date.now() - cacheLista.at < 2 * 60e3) return cacheLista.valor;
  const hoy = new Date(); const desde = claveMes(hoy.getUTCFullYear(), hoy.getUTCMonth()) - (MESES_ATRAS - 1);
  const { semanas, sueltos } = await recorrer({ filtroMes: (a, m) => claveMes(a, m) >= desde });
  const porSemana = new Map();
  const sumar = (sem, local, n) => { if (!porSemana.has(sem)) porSemana.set(sem, { nombre: sem, archivos: 0, locales: new Set(), modificado: null }); const x = porSemana.get(sem); x.archivos += n; x.locales.add(local); };
  for (const w of semanas) if (w.semana) sumar(w.semana, w.local, w.cantidad);
  for (const s of sueltos) for (const f of s.fotos) { const d = N.fechaDeArchivo(f.name) || String(f.createdDateTime || '').slice(0, 10); if (d) sumar(N.lunes(new Date(d + 'T00:00:00Z')), s.local, 1); }
  const valor = [...porSemana.values()].map((x) => ({ nombre: x.nombre, archivos: x.archivos, locales: x.locales.size })).sort((a, b) => b.nombre.localeCompare(a.nombre));
  valor.sinFecha = semanas.filter((w) => !w.semana).map((w) => w.ruta);
  cacheLista = { at: Date.now(), valor };
  return valor;
}

// Todas las fotos de una semana (lunes AAAA-MM-DD), de todos los locales. `ruta` queda relativa a SP_FOLDER
// ("<Local>/<Año>/<Mes>/<Semana>/archivo"), así el local se lee de la carpeta raíz.
async function archivosSemana(semana) {
  const ini = Date.parse(semana + 'T00:00:00Z'); if (isNaN(ini)) throw new Error(`Semana inválida: ${semana}`);
  const fin = new Date(ini + 6 * 864e5);
  const meses = new Set([claveMes(new Date(ini).getUTCFullYear(), new Date(ini).getUTCMonth()), claveMes(fin.getUTCFullYear(), fin.getUTCMonth())]);
  const { semanas, sueltos } = await recorrer({ filtroMes: (a, m) => meses.has(claveMes(a, m)), conArchivos: true });
  const out = [];
  for (const w of semanas) if (w.semana === semana) for (const f of w.archivos) {
    const d = N.fechaDeArchivo(f.nombre);
    const aviso = d && (d < N.sumarDias(semana, -7) || d > N.sumarDias(semana, 13)) ? `La fecha del archivo (${d}) no calza con la semana de la carpeta "${w.nombre}".` : null;
    out.push({ ...f, carpetaSemana: w.nombre, semanaComo: w.como, aviso });
  }
  for (const s of sueltos) for (const it of s.fotos) {
    const d = N.fechaDeArchivo(it.name) || String(it.createdDateTime || '').slice(0, 10);
    if (d && N.lunes(new Date(d + 'T00:00:00Z')) === semana) out.push({ ...archivoDe(it, `${s.ruta}/${it.name}`), carpetaSemana: null, semanaComo: 'fecha_archivo', aviso: `Sin carpeta de semana: se asignó por la fecha ${N.fechaDeArchivo(it.name) ? 'del nombre' : 'de subida'} (${d}).` });
  }
  return out;
}
// Descarga una foto. HEIC/HEIF (iPhone) se piden como JPEG a través de las miniaturas de Graph.
async function descargar(item) {
  const d = await drive();
  if (/heic|heif/.test(item.tipo) || /\.(heic|heif)$/i.test(item.nombre)) return get(`/drives/${d}/items/${item.id}/thumbnails/0/c2048x2048/content`, { raw: true });
  return get(`/drives/${d}/items/${item.id}/content`, { raw: true });
}

module.exports = { cfg, configurado, carpetasSemana, archivosSemana, descargar, _interno: { children } };
