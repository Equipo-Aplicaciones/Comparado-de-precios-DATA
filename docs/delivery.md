# Delivery — pendiente para retomar

Notas del 14 de diciembre de 2026. La vista de tienda no se toca: `data/db.json` y `GET /api/db` siguen siendo solo presencial.

## Qué ya está hecho

- Botón **Delivery** entre Usuarios y Salir. En esa vista el botón dice **Presencial**.
- Al cambiar de vista hay un indicador de carga.
- Pestañas de delivery: Panel ejecutivo, Resumen, vs Semana anterior, Menús, Producto y local, Tarragona vs KFC, Evolución mensual.
- Ocultas en delivery: Lienzo y promociones, Auditoría.
- La vista delivery no escribe. Un `POST` desde ahí se rechaza antes de llegar a `data/db.json`. El botón de procesar fotos se oculta en delivery.
- Tarragona vs KFC en delivery muestra «Comparativo delivery sin datos» y no cifras.
- El resto de las pestañas de delivery leen colecciones vacías (maestro de locales sí se ve, para las zonas).

## Qué hay que construir

Una fuente de lectura aparte, para no mezclarla con las fotos de tienda.

- Archivo: `data/db-delivery.json` (mismo esquema que `data/db.json`, arranca vacío).
- Lectura: `GET /api/delivery`.
- La vista delivery deja de vaciar `/api/db` y pasa a leer ese endpoint.
- El maestro de locales no se guarda en el archivo de delivery. Al armar la respuesta se adjunta desde la tienda, solo lectura, para la zona y la cobertura.
- La inyección de menús (Tarragona y KFC) queda para después. Cuando exista, escribe solo `db-delivery.json`.

## Comparación

Productos de delivery de Tarragona (PedidosYa, Uber, Rappi y web) contra precios KFC delivery. No es contra el precio de tienda ni contra el Precio 1 de la planilla presencial.

## Indicadores del panel ejecutivo

Las mismas fórmulas que presencial, leyendo la semana de delivery:

- precio KFC más común entre locales
- diferencia contra Tarragona (Tarragona − KFC)
- cambios contra la semana anterior
- listas de precio
- promociones
- cobertura por zona
- evolución mensual (índice Σ Tarragona / Σ KFC × 100; el mes usa la última semana en que se vio el producto)

Cobertura y «reportó ambas semanas» hoy cuentan una entrada en `fotos` por local, no solo el precio. Las listas las lee el panel desde `menu_precio.asignacion` (no las recalcula en el navegador). Sin esos dos campos, esos indicadores quedan en cero aunque haya precios.

## Formato de `data/db-delivery.json`

La clave de semana es el lunes `AAAA-MM-DD`. `local` es el nombre del maestro. `precio` es un entero en pesos. Entra al cálculo si `confianza` es `"alta"` o `validado` es `true`. El `producto` KFC tiene que estar en `kfc_productos` del par. Hace falta una segunda semana para los cambios, y otro mes para la variación mensual.

`tga_precio` es el único precio Tarragona que el panel usa hoy para la diferencia y el índice. `canales` guarda los cuatro precios (PedidosYa, Uber, Rappi, web) para cuando el comparativo los muestre por separado. Hay que definir cuál de los cuatro llena `tga_precio`.

```json
{
  "version": 1,
  "collections": {
    "semanas": {
      "2026-12-07": {
        "fotos": [
          { "local": "Mall Plaza Vespucio", "tipo": "Menú", "legibilidad": "buena" }
        ],
        "registros": [
          {
            "id": "D1",
            "local": "Mall Plaza Vespucio",
            "marca": "KFC",
            "producto": "Combo 8 piezas",
            "seccion": "Combos",
            "precio": 9990,
            "es_promo": false,
            "soporte": "Panel",
            "confianza": "alta",
            "validado": true
          }
        ],
        "precios_tarragona": { "fuente": "delivery", "precios": { "K012": 8990 } },
        "menu_precio": { "asignacion": { "Mall Plaza Vespucio": 1 } }
      }
    },
    "hallazgos": {},
    "conclusiones": {},
    "correcciones": {}
  },
  "docs": {
    "equivalencias/kfc_tga": {
      "pares": [
        {
          "id": "K012",
          "seccion": "Combos",
          "kfc_ref": "Combo 8 piezas",
          "kfc_productos": ["Combo 8 piezas"],
          "tga": "Combo 8 presas",
          "tga_precio": 8990,
          "canales": { "pedidosya": 8990, "uber": 9490, "rappi": 9290, "web": 8990 }
        }
      ]
    }
  }
}
```

Secciones que arman lista de precio: Combos, Boxes, Twister y Sándwiches, Para compartir, Buckets, Agregados y postres. Una lista se reconoce con al menos 10 productos al mismo precio. Las filas con `es_promo: true` van a promociones y no a la lista regular.

## Siguiente paso

1. Crear `data/db-delivery.json` vacío y `GET /api/delivery`.
2. Apuntar la vista delivery a esa lectura.
3. Definir qué canal llena `tga_precio`.
4. Recién después, el endpoint que inyecta los dos menús y recalcula la semana.
