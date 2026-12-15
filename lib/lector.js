// Lectura de fotos de menuboards con Claude y redacción de borradores de hallazgos y conclusiones.
// Regla del proyecto: Claude solo LEE precios y REDACTA textos. Todos los cálculos los hace el código.
'use strict';
const Anthropic = require('@anthropic-ai/sdk');
const sharp = require('sharp');

const MODEL = process.env.ANTHROPIC_MODEL || 'claude-opus-5-5';
const EFFORT = process.env.ANTHROPIC_EFFORT || 'high';
const FALLBACKS = (process.env.ANTHROPIC_FALLBACKS || 'default') !== 'off';
const ZOOM = (process.env.LECTURA_ZOOM || 'si') !== 'no';
const configurado = () => !!process.env.ANTHROPIC_API_KEY;
let client = null;
const cli = () => (client = client || new Anthropic({ maxRetries: 4 }));

const SECCIONES = ['Combos', 'Boxes', 'Twister y Sándwiches', 'Para compartir', 'Buckets', 'Agregados y postres', 'Lienzo', 'Promoción'];
const LIENZO = ['Combo Ruster', 'Wow Box', 'Wow Box Dúo', 'Wow Bucket', 'Chicken Share 8 Strips (promo)'];
const nulo = (t) => ({ anyOf: [{ type: t }, { type: 'null' }] });

const SCHEMA_FOTO = {
  type: 'object', additionalProperties: false,
  required: ['marca', 'tipo', 'legibilidad', 'marcas_vistas', 'nota', 'precios'],
  properties: {
    marca: { type: 'string', description: 'Marca dueña del menú fotografiado: KFC, Tarragona u otra.' },
    tipo: { type: 'string', enum: ['Menú', 'Lienzo', 'Tótem', 'Promoción', 'Sin precios'] },
    legibilidad: { type: 'string', enum: ['buena', 'regular', 'mala'] },
    marcas_vistas: { type: 'array', items: { type: 'string' } },
    nota: { type: 'string' },
    precios: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['producto', 'producto_original', 'seccion', 'categoria', 'soporte', 'precio', 'precio_antes', 'es_promo', 'tipo_promo', 'condicion', 'condicion_original', 'descuento_pct', 'descripcion', 'confianza', 'ref_planilla', 'nota'],
        properties: {
          producto: { type: 'string' },
          ref_planilla: { type: 'string', description: 'Nombre exacto del producto KFC de la planilla de equivalencias que es este mismo producto, o "" si no hay uno igual.' },
          producto_original: { type: 'string' },
          seccion: { type: 'string', enum: SECCIONES },
          categoria: { type: 'string' },
          soporte: { type: 'string', enum: ['Pantalla menú', 'Panel fijo', 'Tótem', 'Afiche/Display'] },
          precio: { type: 'integer' },
          precio_antes: nulo('integer'),
          es_promo: { type: 'boolean' },
          tipo_promo: { type: 'string' },
          condicion: { type: 'string' },
          condicion_original: { type: 'string' },
          descuento_pct: nulo('number'),
          descripcion: { type: 'string' },
          confianza: { type: 'string', enum: ['alta', 'media', 'baja'] },
          nota: { type: 'string' },
        },
      },
    },
  },
};

const SCHEMA_TEXTOS = {
  type: 'object', additionalProperties: false, required: ['hallazgos', 'conclusiones'],
  properties: { hallazgos: { type: 'array', items: { type: 'string' } }, conclusiones: { type: 'array', items: { type: 'string' } } },
};

// Modo de lectura de fotos: "lote" (Message Batches API, 50% más barato, resultados en minutos u horas)
// o "directo" (respuesta inmediata, precio normal). Los textos semanales siempre van en directo.
const MODO_LOTE = (process.env.LECTURA_MODO || 'lote').toLowerCase() !== 'directo';

const params = ({ content, schema, maxTokens = 32000 }) => ({
  model: MODEL,
  max_tokens: maxTokens,
  output_config: { effort: EFFORT, format: { type: 'json_schema', schema } },
  messages: [{ role: 'user', content }],
});

// Valida la respuesta de Claude (directa o de un lote) y devuelve el JSON leído.
function interpretar(msg) {
  if (msg.stop_reason === 'refusal') throw new Error('Claude no procesó la solicitud (refusal).');
  if (msg.stop_reason === 'max_tokens') throw new Error('La respuesta de Claude quedó cortada (max_tokens).');
  const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return { data: JSON.parse(text), usage: msg.usage };
}

async function pedir(opts) {
  const p = params(opts);
  const stream = FALLBACKS
    ? cli().beta.messages.stream({ ...p, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' })
    : cli().messages.stream(p);
  return interpretar(await stream.finalMessage());
}

// ---------- lotes (Message Batches API) ----------
// Un lote no admite "fallbacks": si Claude rechaza una foto, procesar.js la reintenta en directo.
const crearLote = (requests) => cli().messages.batches.create({ requests });
const estadoLote = (id) => cli().messages.batches.retrieve(id);
async function* resultadosLote(id) { for await (const r of await cli().messages.batches.results(id)) yield r; }

// Prepara la foto: JPEG para el dashboard (≤2000 px) y las imágenes para Claude
// (completa + dos acercamientos con traslape, para leer la letra chica).
async function prepararFoto(buf) {
  // Orientación EXIF aplicada una sola vez; el resto trabaja sobre la imagen "derecha".
  const plano = await sharp(buf, { failOn: 'none' }).rotate().jpeg({ quality: 92 }).toBuffer();
  const { width: W, height: H } = await sharp(plano).metadata();
  const dashboard = await sharp(plano).resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
  const aClaude = (img) => img.resize({ width: 1568, height: 1568, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();
  const imagenes = [await aClaude(sharp(plano))];
  if (ZOOM && W && H && Math.max(W, H) > 1800) {
    const horizontal = W >= H; const L = horizontal ? W : H; const mitad = Math.round(L * 0.55);
    for (const ini of [0, L - mitad]) {
      const region = horizontal ? { left: ini, top: 0, width: mitad, height: H } : { left: 0, top: ini, width: W, height: mitad };
      imagenes.push(await aClaude(sharp(plano).extract(region)));
    }
  }
  return { dashboard, imagenes, ancho: W, alto: H };
}

function promptFoto({ local, marcaNombre, tipoNombre, catalogo, equivalencias, nZoom }) {
  const cat = Object.entries(catalogo).map(([s, ps]) => `- ${s}: ${ps.join(' · ')}`).join('\n');
  const tga = [...new Map((equivalencias || []).filter((p) => p.tga).map((p) => [p.tga, p])).values()].map((p) => `- ${p.tga}${p.tga_detalle ? ' (' + p.tga_detalle + ')' : ''}`).join('\n');
  const kfcRef = [...new Map((equivalencias || []).filter((p) => p.kfc_ref).map((p) => [p.kfc_ref, p])).values()]
    .map((p) => `- "${p.kfc_ref}"${p.kfc_detalle ? ': ' + p.kfc_detalle : ''}${(p.kfc_productos || []).filter((k) => k !== p.kfc_ref).length ? ' (en fotos anteriores: ' + p.kfc_productos.filter((k) => k !== p.kfc_ref).join(' · ') + ')' : ''}`).join('\n');
  return `Eres parte del monitoreo semanal de precios de Tarragona (cadena chilena de pollo frito). Recibes ${nZoom ? `una foto y ${nZoom} acercamientos de la misma foto (la primera imagen es la foto completa; las siguientes son mitades ampliadas para leer la letra chica; no cuentes dos veces un mismo precio)` : 'una foto'} tomada en el local Tarragona "${local}".
${marcaNombre ? `Según el nombre del archivo, la foto es de la marca ${marcaNombre}.` : 'El nombre del archivo no indica la marca: identifícala en la foto.'}${tipoNombre ? ` Según el nombre del archivo, es un ${tipoNombre}.` : ''}

Tarea: registra cada producto con precio visible.

Reglas de lectura (son las mismas del piloto, no las cambies):
- confianza "alta" solo si producto y precio se leen sin ninguna duda. "media" o "baja" si hay reflejos, letra chica dudosa, foto lejana o el precio podría corresponder a otro producto. Nunca completes ni adivines dígitos: si no se lee, no lo registres o márcalo "baja" con una nota.
- precio en pesos chilenos, entero, sin puntos ($4.990 → 4990). precio_antes solo si hay precio tachado.
- producto: usa EXACTAMENTE el nombre del catálogo de abajo cuando sea el mismo producto (aunque en la foto esté escrito distinto); si es nuevo, escribe un nombre corto y claro. producto_original: el texto tal como aparece.
- seccion: una de ${SECCIONES.join(', ')}. Usa "Lienzo" para los precios del lienzo/panel de promociones fijo de KFC (productos típicos: ${LIENZO.join(', ')}) y "Promoción" para afiches, tótems promocionales u ofertas que no son de la carta.
- soporte: "Pantalla menú" (TV de menú), "Panel fijo" (lienzo), "Tótem" (autoservicio) o "Afiche/Display".
- es_promo true si es oferta (precio especial, % de descuento, días específicos, exclusivo app, Junaeb). Indica tipo_promo ("Precio especial", "% descuento", "Por días", "Combo promocional", "Beca Junaeb", "Exclusivo App"), condicion normalizada ("Lunes a jueves", "Todos los días", "Solo con beca Junaeb", "Exclusivo KFC App"...) y condicion_original tal cual. Si no es promo, deja esos campos en "" y descuento_pct en null.
- descripcion: qué incluye el producto si está escrito (ej. "1 sándwich + papa regular + bebida regular"); si no, "".
- tipo de la foto: "Menú" (pantallas/TV de menú), "Lienzo", "Tótem", "Promoción" o "Sin precios" si no hay precios legibles.
- legibilidad de la foto completa: buena, regular o mala. nota: una frase breve con lo relevante (reflejos, partes cortadas, promociones bancarias sin precio, etc.).
- marca: la marca dueña del menú fotografiado ("KFC", "Tarragona" u otra competencia). marcas_vistas: todas las marcas que aparecen.
- ref_planilla: si el producto KFC es el mismo combo que uno de la lista "Productos KFC de la planilla de equivalencias" de abajo (mismo contenido; el nombre puede variar), escribe el nombre de la planilla exactamente como aparece entre comillas. Si no hay uno igual, o la foto no es de KFC, deja "". No fuerces el vínculo: un combo con distinto contenido (otro número de presas/strips, sin bebida, etc.) no es el mismo.

Catálogo de productos KFC ya registrados en semanas anteriores (por sección):
${cat || '(sin catálogo)'}

Productos KFC de la planilla de equivalencias del área Comercial:
${kfcRef || '(sin planilla)'}

Productos Tarragona de la planilla de equivalencias (si la foto es de Tarragona, usa estos nombres exactos cuando corresponda):
${tga || '(sin planilla)'}`;
}

function contenidoFoto({ imagenes, local, marcaNombre, tipoNombre, catalogo, equivalencias }) {
  const content = imagenes.map((b) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: b.toString('base64') } }));
  content.push({ type: 'text', text: promptFoto({ local, marcaNombre, tipoNombre, catalogo, equivalencias, nZoom: imagenes.length - 1 }) });
  return { content, schema: SCHEMA_FOTO };
}
const leerFoto = (args) => pedir(contenidoFoto(args));
// Parámetros de la misma lectura para enviarla dentro de un lote.
const paramsFoto = (args) => params(contenidoFoto(args));

async function redactarTextos(hechos) {
  const prompt = `Redacta en español de Chile, claro y directo, los textos semanales del dashboard "Monitoreo de Precios de la Competencia" de Tarragona (cadena chilena de pollo frito; competidor principal: KFC).

Usa SOLO las cifras del JSON de abajo; no calcules porcentajes ni cifras nuevas y no inventes datos. Si algo no está en el JSON, no lo menciones. Escribe los nombres de los locales tal como aparecen (la página filtra los hallazgos por nombre de local).

- hallazgos: entre 4 y 8 frases o párrafos breves sobre la semana: cuántos locales reportaron (vs la semana anterior), fotos válidas y replicadas, precios confirmados y lecturas descartadas por calidad baja, cambios de precio de KFC, promociones nuevas, locales que dejaron de reportar, archivos que no se pudieron asignar, y diferencias entre los precios que muestran las pantallas de Tarragona y la planilla de equivalencias (si las hay).
- conclusiones: entre 3 y 6 conclusiones del comparativo Tarragona vs KFC (dónde Tarragona es más barato o más caro y por cuánto, según las filas entregadas), pensando en la Gerencia Comercial.

Las lecturas se validan solas según su calidad (calidad_lecturas): las de confianza alta y media entran al análisis; las de confianza baja se descartan solas. Si las descartadas son muchas, dilo y nombra el problema (fotos poco legibles). No hables de lecturas "por revisar".

JSON:
${JSON.stringify(hechos, null, 1)}`;
  return pedir({ content: [{ type: 'text', text: prompt }], schema: SCHEMA_TEXTOS, maxTokens: 16000 });
}

module.exports = {
  MODEL, MODO_LOTE, configurado, prepararFoto, leerFoto, redactarTextos, SECCIONES, LIENZO,
  paramsFoto, interpretar, crearLote, estadoLote, resultadosLote,
};
