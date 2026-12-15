# CLAUDE.md — Monitoreo de Precios de la Competencia

Contexto para Claude Code. Léelo antes de cambiar código.

## Qué es

Dashboard semanal de Tarragona (QSR de pollo frito, 103 tiendas en Chile; competidor directo: KFC) con precios de la competencia
leídos de fotos de menuboards que suben los locales a SharePoint (`https://tarragonachile.sharepoint.com/sites/Menu_tiendas`).
Nació como artifact de claude.ai (piloto oct-2026) y se exportó como `original/Monitor2.html` (versión de solo lectura con datos embebidos).

## Regla principal: el HTML está aprobado por el área de Data

- **No modificar** estilos, estructura ni la lógica del dashboard. `public/index.html` se GENERA con `scripts/preparar.js`
  desde `original/Monitor2.html`: quita solo el `<script>` de datos embebidos y agrega `/conexion.js` y `/sharepoint-boton.js`.
  `public/index.huella.json` guarda la huella de la lógica original para verificar que no cambió.
- **Excepción 2026-11-26 (pedida por el usuario):** `public/index.html` se editó directamente: se eliminó la página 7
  "Cómo funciona el piloto" (pestaña, sección, `renderPiloto` y su CSS) y la pestaña Menús quedó en orden filtros → tablas → imágenes
  (con local elegido: *Precios de <local>* → *Carta por Menú Precio* → *Fotos de <local>* → listas con galerías), con filtros fijos (sticky),
  búsqueda de producto (`P2.q`, `filtrarTablas()` oculta filas sin re-dibujar), diseño más compacto (CSS bajo `#page-menus`) y
  `visor()`: zoom en la misma vista (rueda, pellizco, botones, doble clic, arrastrar, teclado, pantalla completa, miniaturas de todas las
  fotos del local). Evolución mensual pasó a ser la pestaña 7. Estos cambios NO están en `original/Monitor2.html`; `scripts/preparar.js`
  ya no sobrescribe `public/index.html` si existe (solo con `--regenerar-index`). Respaldo previo: `data/respaldos/index-antes-cambios-menus-20261126.html`.
- **Desde 2026-11-26 el usuario administra el HTML y autorizó modificarlo directamente** (ya no rige la restricción del área de Data).
  Pestaña **Panel ejecutivo** (primera y por defecto, `renderEjecutivo()`, `#page-ejecutivo`): indicadores consolidados de la auditoría
  (cobertura, pendientes, fotos recibidas/con problemas, precios útiles), calidad de reportes, alertas accionables, embudo foto→precio útil,
  cobertura por zona y jefe zonal (maestro actual; pendiente archivo por zonal), evolución por semana y operación/escalabilidad (`/api/procesos`).
  Todo enlaza a Auditoría con `irAuditoria({estado, zona, jefe, q, ancla})` (P6.jefe filtra por jefe zonal; botón "Volver al panel ejecutivo").
  Enlaces directos por hash: `#ejecutivo`, `#auditoria`, `#menus`, `#evolucion`, etc. En Menús, clic en la foto de un local → ficha
  (`fichaLocal()`: datos del maestro, calificación, precios y fotos con `visor()`). Auditoría muestra las fotos del local con `visor()`.
- **2026-11-30:** Lienzo y promociones usa `visor()` (lienzo de referencia, detalle del local = lienzo + resto de sus fotos como miniaturas,
  fotos de promociones en un visor). Panel ejecutivo rediseñado: navegación fija por secciones (resalta la visible), dona de cobertura
  (verde ≥ 80 %, ámbar 50–79 %, rojo < 50 %), tarjetas de color con minigráfico semanal, accesos "Ir a…" a cada pestaña, filtros de alertas,
  embudo clicable, zonas/jefes con alternador y orden por columna, gráfico de cobertura por semana (clic = abre la semana), animación solo al
  cambiar semana/filtro. Enlaces: `#ejecutivo/<sección>` (ej-indicadores, ej-accesos, ej-calidad, ej-alertas, ej-embudo, ej-zonas, ej-semanas,
  ej-operacion) y `?semana=AAAA-MM-DD&zona=…&local=…` (botones 🔗 "Copiar enlace"). Colores en `--c1..--c8`, `--ok/--medio/--bajo`.
  Respaldo: `data/respaldos/index-antes-lienzo-zoom-panel-20261130.html`. `public/` va dentro de la imagen: tras editar, `docker compose up -d --build`.
- **2026-12-01 (pedido de Comercial):** (1) **Listas de precios** (`menuPrecio()` en `lib/procesar.js`): una lista existe solo si se
  sostiene en ≥ `LISTA_MIN_PRODUCTOS` (10) productos; un local se suma a una lista si calza (≥ 3 iguales y diferencias ≤ max(`LISTA_TOLERANCIA`=2, 20%));
  locales con < 10 productos no abren lista (se suman o quedan Sin clasificar con motivo). Guarda `listas`, `detalle` (iguales/distintos por local),
  `sin_clasificar`, `regla`. Semana 11-23 recalculada: 5 → 4 listas. (2) `public/exportar.js`: botón "⬇ Descargar Excel" sobre cada `.table-box`
  (MutationObserver; exporta filas visibles; CLP como número; SheetJS cargado a demanda desde `/vendor/xlsx.full.min.js` = `lib/vendor`).
  (3) Lienzo: `lienzoDatos(sem)` + tarjeta *Consistencia del precio del lienzo* (`#lienzo-consistencia`: al precio común / otro precio / foto sin
  lectura / sin foto) y celdas "sin foto"/"no leído". (4) `jefesPendientes()`: tarjetas por jefe zonal con locales pendientes (Auditoría y Panel ejecutivo).
  (5) Pestaña **2 vs Semana anterior** (`renderSemanal()`, `#semanal`, `comparaSemanas()`); pestañas renumeradas (Evolución = 8).
  (6) Panel ejecutivo: sección `#ejecutivo/ej-precios` (lienzo a precio alto, listas y su distribución, cambios vs semana anterior, promociones,
  Tarragona vs KFC con `tgaResumen()`, % lienzo al precio común). Respaldos: `data/respaldos/*-20261201*`.
- **2026-12-09 Eliminar semana:** en el diálogo *Procesar fotos SharePoint* → "Eliminar una semana completa y volver a cargarla" (solo admin).
  `GET /api/sp/semanas-cargadas`, `POST /api/sp/eliminar-semana {semana, confirmacion, reprocesar}` → `eliminarSemana()` en `lib/procesar.js`:
  borra `semanas[s]`, `hallazgos[s]`, `conclusiones[s]` y las `correcciones` de la semana; respaldo `data/respaldos/db-antes-eliminar-<s>-<ts>.json`
  y las imágenes que solo usaba esa semana se MUEVEN a `data/respaldos/blobs-<s>-<ts>/`. Queda en `auditoria.jsonl` (no en procesos.jsonl).
  Ojo: una foto idéntica (mismo SHA) a otra semana vuelve a quedar `repetida_de` al reprocesar. `data/respaldos` debe ser de uid 1000.
- Todo lo nuevo va **fuera** del HTML aprobado: `public/conexion.js` (implementa `window.claude.use('db'|'user')` contra `/api/db`),
  `public/sharepoint-boton.js` (botón + diálogo), servidor y `lib/`.
- Claude solo lee fotos y redacta borradores. Los indicadores los calcula la página. `lib/procesar.js` calcula en código
  `menu_precio` (agrupación por precios coincidentes) y los "hechos" que Claude usa para redactar.

## Modelo de datos (`data/db.json`, mismo esquema que el artifact)

- `collections.semanas[AAAA-MM-DD]`: `fotos[]`, `registros[]` (marca KFC u otra competencia), `foto_menu`, `foto_lienzo`, `foto_urls`,
  `fotos_promo`, `menu_precio`, `cargado`, `carpeta`. Campos agregados que el dashboard ignora: `fotos_tarragona[]`,
  `registros_tarragona[]` (fotos `tarra_*`), `avisos_carga[]`, y en cada foto `sha`, `sp_id`, `ruta`, `subido_por`.
- `collections.hallazgos|conclusiones[semana]`: `{estado: borrador|aprobado, items:[{id,texto}], historial, …}`. El proceso no reescribe
  textos aprobados ni editados por una persona.
- `collections.correcciones[id]`: correcciones de editores (página 4), aplicadas sobre `registros` por `registro_id`.
- `docs['locales/maestro']` (102 locales, alias de carpeta, IDK, zona) y `docs['equivalencias/kfc_tga']` (`pares` KFC ↔ Tarragona con
  `id` K###, `sku`, `canal`; `kfc_sin_par` = productos KFC de la planilla sin equivalente Tarragona).
- Fotos en `data/blobs/<32 hex>.jpg`, servidas en `/_blob/<id>` (misma ruta que el piloto).
- Escrituras permitidas desde la página (solo editores): `hallazgos/*`, `conclusiones/*` (set/update) y `correcciones` (add).

## Archivos

- `public/filtro-mes.js`: selector **Mes** antes de `#sel-semana`; deja en `#sel-semana` solo las semanas del mes y las rotula
  `Semana N · rango` (regla jueves, igual que `lib/nombres.js`). Expone `window.__filtroMes`.
- `public/evolucion.js`: pestaña **7 Evolución mensual** (era la 8 hasta 2026-11-26) (sección `#page-evolucion`): índice de precio Σ Tarragona/Σ KFC por mes,
  variación de la diferencia por producto vs mes anterior, posición por sección, puntos a favor/en contra y otras marcas. Reglas fijas,
  mismos criterios que la página 5; precio del mes = última semana del mes en que se vio. Tarragona = `semanas[..].precios_tarragona`
  (guardado por `derivar()` en `lib/procesar.js` la primera vez que se procesa la semana) o, si falta, Precio 1 vigente de la planilla.
  Usa MutationObserver para mantener su pestaña visible cuando el dashboard re-renderiza.
- 2026-11-19: se eliminaron las 3 semanas de prueba del piloto (2026-10-12/19/26) con sus hallazgos, conclusiones, 61 correcciones y
  146 fotos. Respaldo en `data/respaldos/*-antes-limpieza-piloto-20261119.*`. `scripts/preparar.js` ya no las vuelve a cargar.
- `server.js`: ingreso con Microsoft 365 (`lib/sso.js`, OIDC código+PKCE, misma app de Entra que Graph; callback `/auth/callback`), usuario/clave solo con `LOGIN_CLAVE=1`;
  cookie `msess` firmada (12 h, se invalida al desactivar el usuario); roles admin/editor/lector; `/admin` + `/api/admin/usuarios` (solo admin);
  `/api/db*`, `/api/sp/*` (solo **admin**). Sin tarea automática desde 2026-11-26: un administrador procesa a demanda cada ~15 días; `POST /api/sp/procesar-varias` procesa varias semanas en cola (`procesarVarias()` en `lib/procesar.js`). Cada proceso queda en `data/procesos.jsonl` (`GET /api/procesos`, para el panel ejecutivo).
- `lib/usuarios.js`: `data/users.json` (id = correo), `SSO_ADMINS` fijos, auditoría en `data/auditoria.jsonl`.
- `lib/sharepoint.js`: Graph client credentials. Estructura **por local**: `SP_FOLDER/<Local>/<Año>/<Mes>/<Semana>/foto`
  (marketing guarda ahí las fotos que los locales mandan por WhatsApp). `carpetasSemana()` arma semanas virtuales (lunes AAAA-MM-DD)
  juntando las carpetas de todos los locales (últimos `SP_MESES`); `archivosSemana(lunes)` trae las fotos de esa semana. Descarga HEIC vía miniatura JPEG.
- `lib/nombres.js`: `interpretarPorLocal` (local = carpeta raíz; marca/tipo opcionales en nombre o subcarpeta), `semanaDeCarpetaMes`
  (`Semana N` con regla `SEMANA_N`, `16 al 22`, `16-11`, fecha), `fechaDeArchivo` (fecha de WhatsApp para fotos sueltas y avisos).
  `interpretar` (formato antiguo `<marca>_<local>_…`) queda sin uso.
- `lib/planilla.js`: lee la planilla *Equivalencias KFC vs Tarragona* del área Comercial (`planilla/*.xlsx`, hoja `PLANILLA_HOJA`, por defecto
  `Equivalencias`; columnas ID, Sección, Producto KFC, …, Precio Tarragona, SKU, Canal, Lámina, Notas) → `equivalencias/kfc_tga`. Es la única fuente
  de pares y precio Tarragona desde 2026-11-18 (reemplazó a *Combos Tarragona vs KFC PRESENCIAL*, eliminada). `kfc_productos` = nombre KFC de la
  planilla + alias (variantes de escritura con `llave()`, y vínculos de Claude por `ref_planilla` con confianza alta). Los nombres KFC de la
  planilla van primero en el catálogo del prompt para que Claude los use tal cual.
- `scripts/alias-local.js`: alias de carpeta → local (`data/alias-locales.json`, leído en cada proceso).
- `lib/lector.js`: Anthropic SDK, salida estructurada (`output_config.format` json_schema), fallbacks del servidor, sharp para JPEG y acercamientos.
- `lib/procesar.js`: proceso incremental (solo fotos nuevas por `sp_id`), duplicados por SHA-256 (misma semana: `duplicada_de`; otra semana: `repetida_de`).
  `LECTURA_MODO=lote` (por defecto): las fotos van a la Message Batches API (50% más barato; sin `fallbacks`), en lotes de hasta `LOTE_MB`.
  El lote pendiente se guarda en `data/lote-pendiente.json` y `reanudar()` lo retoma al partir el servidor. Lo rechazado/fallido/expirado
  se reintenta en directo. Las fotos idénticas dentro de la semana no se envían (copian la lectura de la original). Los textos semanales van en directo.
  Medido 2026-11-18 en lote con el proceso real (incluye catálogo en el prompt): ~8.500 tokens de entrada + ~1.200 de salida por foto ≈ USD 0,029 (en directo ≈ USD 0,058).
- **Validación automática por calidad (desde 2026-11-24)**: `clasificar()` en `lib/procesar.js`. Confianza alta y media → `registros` con
  `validado: true, validacion: 'automatica'` (entran solas al análisis; el dashboard las cuenta como confiables). Confianza baja → `registros_descartados`
  (el dashboard no lo lee). La lista "Lecturas por revisar" de la página 4 queda vacía; los editores solo aprueban hallazgos/conclusiones.
  Los hechos para redactar incluyen `calidad_lecturas`. Respaldo previo: `data/respaldos/*-antes-validacion-auto-20261124*`.
- `usuarios.js`: `agregar <u> [editor|lector] [Nombre]`, `rol`, `eliminar`, `listar`.

## Convenciones

- Interfaz y textos en español de Chile. Montos CLP con `$` y separador de miles.
- Nunca exponer API keys ni el secreto de Graph al navegador ni a logs.
- Los locales solo fotografían la competencia; el precio Tarragona sale de la planilla de equivalencias del área Comercial (no de fotos).
- Pendiente de definir con Data: si la página 5 debe mostrar el precio de las TV Tarragona fotografiadas (`PRECIO_TARRAGONA=fotos`);
  la nota fija de esa página dice "Precio 1 de la planilla", por eso el modo por defecto es `planilla`.
