// Validación fase 1 (solo lectura, no guarda nada en el dashboard):
//   1. Conecta a SharePoint y encuentra la biblioteca.
//   2. Revisa qué carpetas raíz calzan con locales del maestro.
//   3. Recorre <Local>/<Año>/<Mes>/<Semana> de un local y muestra a qué semana queda cada carpeta.
//   4. (con --leer) Descarga fotos de esa semana, Claude las lee y compara KFC contra la hoja "ALZA PRECIO 11-11".
// Uso:
//   docker compose run --rm app node scripts/validar-fase1.js                      → pasos 1-3 con "10 de Julio"
//   docker compose run --rm app node scripts/validar-fase1.js "10 de Julio" --leer 2  → además lee 2 fotos de la última semana
'use strict';
const sp = require('../lib/sharepoint');
const N = require('../lib/nombres');
const store = require('../lib/store');
const planilla = require('../lib/planilla');

const args = process.argv.slice(2);
const local = args.find((a) => !a.startsWith('--') && !/^\d+$/.test(a)) || '10 de Julio';
const iLeer = args.indexOf('--leer'); const nLeer = iLeer >= 0 ? Number(args[iLeer + 1]) || 1 : 0;
const ok = (m) => console.log('  OK    ' + m), mal = (m) => console.log('  FALLA ' + m), info = (m) => console.log('        ' + m);
const clp = (n) => (n == null ? '—' : '$' + Number(n).toLocaleString('es-CL'));

(async () => {
  console.log(`1. SharePoint: ${sp.cfg.host}${sp.cfg.site} · carpeta "${sp.cfg.folder || '(raíz de la biblioteca)'}"`);
  if (!sp.configurado()) { mal('Faltan GRAPH_TENANT_ID / GRAPH_CLIENT_ID / GRAPH_CLIENT_SECRET en .env'); process.exit(1); }
  const { children } = sp._interno;
  let raiz;
  try { raiz = (await children(sp.cfg.folder)).filter((x) => x.folder); ok(`Conectado. ${raiz.length} carpetas en la raíz.`); }
  catch (e) { mal(e.message); if (/403|denied/i.test(e.message)) info('La app no tiene permiso de lectura sobre el sitio Menu_tiendas.'); process.exit(1); }

  console.log('\n2. Carpetas raíz vs maestro de locales');
  const idx = N.indiceLocales(((store.getDoc('locales/maestro') || {}).locales) || []);
  const si = [], no = [];
  for (const c of raiz) { const b = N.buscarLocal(c.name, idx); (b ? si : no).push(b ? `${c.name}${b.exacto ? '' : ' → ' + b.local + ' (por parecido)'}` : c.name); }
  ok(`${si.length} carpetas reconocidas como local`);
  if (no.length) { console.log(`  AVISO ${no.length} carpetas NO calzan con el maestro (se ignoran o quedan "Sin identificar"):`); info(no.join(' · ')); }

  console.log(`\n3. Estructura del local "${local}"`);
  const carpetaLocal = raiz.find((c) => N.slug(c.name) === N.slug(local));
  if (!carpetaLocal) { mal(`No existe la carpeta "${local}" en la raíz.`); process.exit(1); }
  const semanas = [];
  for (const a of (await children(`${sp.cfg.folder ? sp.cfg.folder + '/' : ''}${carpetaLocal.name}`)).filter((x) => x.folder)) {
    const anio = N.anioDeCarpeta(a.name); if (!anio) { info(`"${a.name}": no es un año, se ignora`); continue; }
    for (const m of (await children(`${sp.cfg.folder ? sp.cfg.folder + '/' : ''}${carpetaLocal.name}/${a.name}`)).filter((x) => x.folder)) {
      const mes = N.mesDeCarpeta(m.name); if (mes == null) { info(`"${a.name}/${m.name}": no es un mes, se ignora`); continue; }
      const ruta = `${carpetaLocal.name}/${a.name}/${m.name}`;
      for (const w of (await children(`${sp.cfg.folder ? sp.cfg.folder + '/' : ''}${ruta}`)).filter((x) => x.folder)) {
        const s = N.semanaDeCarpetaMes(w.name, anio, mes);
        if (!s) { mal(`"${ruta}/${w.name}": nombre de semana no reconocido`); continue; }
        const fotos = (await children(`${sp.cfg.folder ? sp.cfg.folder + '/' : ''}${ruta}/${w.name}`)).filter((x) => x.file);
        const fechas = fotos.map((f) => N.fechaDeArchivo(f.name)).filter(Boolean).sort();
        const fuera = fechas.filter((d) => d < N.sumarDias(s.semana, -7) || d > N.sumarDias(s.semana, 13));
        console.log(`        ${ruta}/${w.name}  →  semana del ${s.semana} al ${N.sumarDias(s.semana, 6)} · ${fotos.length} archivos` +
          (fechas.length ? ` · fechas WhatsApp ${fechas[0]} a ${fechas[fechas.length - 1]}` : '') + (fuera.length ? `  ⚠ ${fuera.length} con fecha fuera de la semana` : ''));
        semanas.push({ ...s, ruta: `${ruta}/${w.name}`, fotos });
      }
    }
  }
  if (!semanas.length) { mal('No se encontraron carpetas de semana.'); process.exit(1); }
  ok(`${semanas.length} carpetas de semana interpretadas.`);

  console.log('\n4. Planilla de equivalencias (área Comercial)');
  const arch = planilla.archivo();
  if (!arch) { mal(`No hay .xlsx con la hoja "${planilla.HOJA}" en ${planilla.DIR}`); process.exit(1); }
  const { pares, sinPar } = planilla.leer(arch.ruta);
  ok(`${arch.nombre}, hoja "${planilla.HOJA}": ${pares.length} pares KFC ↔ Tarragona, ${sinPar.length} productos KFC sin par.`);
  if (!nLeer) { console.log('\nConexión y estructura validadas. Para probar lectura + comparación: agregar  --leer 2'); return; }

  console.log(`\n5. Lectura con Claude y comparación (${nLeer} foto(s) de la semana más reciente)`);
  const lector = require('../lib/lector');
  if (!lector.configurado()) { mal('Falta ANTHROPIC_API_KEY en .env'); process.exit(1); }
  const ult = semanas.sort((a, b) => b.semana.localeCompare(a.semana))[0];
  const fotos = ult.fotos.filter((f) => /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name)).slice(0, nLeer);
  // alias ya conocidos (los que tiene el dashboard) para cruzar también por nombre
  const previos = ((store.getDoc('equivalencias/kfc_tga') || {}).pares) || [];
  for (const p of pares) { const x = previos.find((q) => q.id && q.id === p.id); if (x) p.kfc_productos = x.kfc_productos || p.kfc_productos; }
  const porRef = new Map(pares.filter((p) => p.kfc_ref).map((p) => [N.slug(p.kfc_ref), p]));
  const porAlias = new Map(pares.flatMap((p) => (p.kfc_productos || []).map((k) => [k, p])));
  for (const f of fotos) {
    const buf = await sp.descargar({ id: f.id, nombre: f.name, tipo: (f.file && f.file.mimeType) || '' });
    const prep = await lector.prepararFoto(buf);
    const { data: x, usage } = await lector.leerFoto({ imagenes: prep.imagenes, local: carpetaLocal.name, marcaNombre: null, tipoNombre: null, catalogo: {}, equivalencias: [...pares, ...sinPar] });
    console.log(`\n        ${ult.ruta}/${f.name} · marca ${x.marca} · ${x.tipo} · legibilidad ${x.legibilidad} · ${x.precios.length} precios · ${usage.input_tokens}+${usage.output_tokens} tokens`);
    if (x.nota) info('Nota: ' + x.nota);
    const filas = x.precios.map((r) => {
      const p = (r.ref_planilla && porRef.get(N.slug(r.ref_planilla))) || porAlias.get(r.producto);
      const dif = p ? p.tga_precio - r.precio : null;
      return { kfc: r.producto, precio: r.precio, conf: r.confianza, tga: p ? p.tga : '', tp: p ? p.tga_precio : null, dif, pct: p ? Math.round((dif / r.precio) * 1000) / 10 : null };
    });
    for (const r of filas) console.log(`        ${r.kfc.padEnd(34)} ${clp(r.precio).padStart(9)} (${r.conf})` + (r.tga ? `  vs  ${r.tga.padEnd(32)} ${clp(r.tp).padStart(9)}  dif ${r.dif > 0 ? '+' : ''}${clp(r.dif)} (${r.pct > 0 ? '+' : ''}${r.pct}%)` : '  —  sin par en la planilla'));
    const n = filas.filter((r) => r.tga).length;
    (n ? ok : mal)(`${n} de ${filas.length} productos cruzados con la planilla.`);
  }
})().catch((e) => { console.error('Error:', e.message); process.exit(1); });
