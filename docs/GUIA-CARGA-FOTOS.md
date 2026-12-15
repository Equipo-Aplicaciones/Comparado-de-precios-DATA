# Cómo se cargan las fotos (flujo vigente desde nov-2026)

```
Local ──WhatsApp──► Marketing ──guarda en la carpeta del local──► SharePoint ──► Monitor (lee y compara)
```

- Los locales **solo fotografían la competencia** (KFC u otra) y envían las fotos por WhatsApp a Marketing.
- Marketing guarda cada foto en la carpeta del local en SharePoint. **No hay que renombrar las fotos.**
- El precio Tarragona **no sale de fotos**: sale de la planilla *Combos Tarragona vs KFC PRESENCIAL* (ver punto 4).

Sitio: **https://tarragonachile.sharepoint.com/sites/Menu_tiendas** · Biblioteca **Documentos** → carpeta **Monitoreo de Precios** (`SP_FOLDER`).

## 1. Estructura de carpetas

```
Monitoreo de Precios/
├── Paseo Phillips/            ← carpeta raíz = LOCAL (así se identifica el local)
│   └── 2026/                  ← año
│       └── 11 Noviembre/      ← mes
│           ├── Semana 2/      ← semana
│           │   ├── IMG-20261110-WA0001.jpg
│           │   └── IMG-20261111-WA0004.jpg
│           └── Semana 3/
│               └── IMG-20261117-WA0003.jpg
└── Lider Puente Alto/
    └── 2026/
        └── Noviembre/
            └── 16 al 22/
                └── IMG-20261118-WA0100.jpg
```

| Nivel | Qué acepta |
|---|---|
| Local | Nombre del local como en el maestro (`Paseo Phillips`), su código IDK (`T002`) o un alias registrado. Mayúsculas y tildes dan igual. |
| Año | `2026` (o cualquier nombre que contenga el año). |
| Mes | `11`, `11 Noviembre`, `Noviembre`, `Nov`. |
| Semana | `Semana 3` / `S3` / `3` (número de semana del mes), `16 al 22` / `16-22` (día en que empieza), `Semana 16-11`, o la fecha `2026-11-16`. |

**Numeración de semanas** (`Semana N`): semanas de lunes a domingo; la semana 1 es la primera cuyo **jueves** cae en el mes
(la semana pertenece al mes donde tiene más días). Noviembre 2026: S1 = 2–8, S2 = 9–15, S3 = 16–22, S4 = 23–29, S5 = 30-nov a 6-dic.
Se puede cambiar con `SEMANA_N` (`contiene_dia_1` o `primer_lunes`). Si hay dudas, usar el formato `16 al 22`, que no admite dos lecturas.

Casos que el sistema resuelve solo:
- **Fotos sueltas en la carpeta del mes** (sin carpeta de semana): se asignan por la fecha del nombre de WhatsApp (`IMG-20261118-WA…`) y queda un aviso.
- **Subcarpetas dentro de la semana** (ej. `KFC/`, `Lienzo/`): se leen, y si su nombre es una marca o tipo, se usa.
- **Fecha de WhatsApp que no calza** con la carpeta de semana (más de una semana de diferencia): se lee igual y queda un aviso para revisar si la foto está en la carpeta correcta.
- **Foto reenviada** de una semana anterior: se detecta por contenido y el local queda como "Replicó foto" en la Auditoría.

## 2. Carpeta de local que no se reconoce

Si una carpeta raíz no calza con ningún local del maestro, sus fotos quedan como **"Sin identificar"** y el botón
**Revisar semana** muestra el nombre de la carpeta. Para asociarla una sola vez:

```bash
docker compose exec app node scripts/alias-local.js "Lider Pte Alto" "Lider Puente Alto"   # nombre o IDK del local
docker compose exec app node scripts/alias-local.js --listar
```

## 3. Procesar

En el dashboard, **Procesar fotos SharePoint** → elegir la semana (lista armada con las carpetas de todos los locales,
últimos `SP_MESES` meses) → **Revisar semana** (muestra local, marca, tipo y avisos de cada foto) → **Procesar fotos nuevas**.
Con `AUTO_PROCESAR=lunes 07:00, diario 21:00` corre solo. Volver a procesar solo lee las fotos nuevas.

## 4. Planilla de combos (precio Tarragona y qué se compara con qué)

Archivo: *Combos Tarragona vs KFC PRESENCIAL*.xlsx, hoja **ALZA PRECIO 11-11** (`PLANILLA_HOJA`). Cada fila es un par
**combo Tarragona ↔ combo KFC**: columnas A–E Tarragona (Lámina, Nombre Combo, Detalle, Precio 1, Precio 2) y F–K KFC
(Lámina, Nombre Combo, Detalle, Precio 1, Precio 2, Precio 3).

- Se deja en `/opt/monitor-precios/planilla/` (se toma el `.xlsx` más reciente; el nombre puede traer "(1)").
- El servidor la relee al partir, cada 10 minutos si el archivo cambió, y antes de cada proceso.
- La página 5 compara el precio KFC leído en las fotos contra el **Precio 1** Tarragona de la planilla.
- **Vínculo foto ↔ planilla:** al leer cada foto, Claude indica a qué "Nombre Combo" KFC de la planilla corresponde cada producto
  (mismo contenido). Con confianza alta, el nombre leído se agrega como alias del par (`kfc_productos`), y desde ahí la página
  lo cruza con Tarragona. Los precios y diferencias los sigue calculando la página. Cada vínculo automático queda registrado
  en `vinculos` del par (producto, semana, registro).
