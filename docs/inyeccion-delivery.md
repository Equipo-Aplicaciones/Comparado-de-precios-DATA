# Inyección de menús delivery

Sesión de administrador (cookie `msess`). Cuerpo `Content-Type: application/json`. Un scrape por request.

No toca `data/db.json` (la vista presencial).

Base: `https://monitorprecios.tarrainnova.cloud`

## Tarragona

`POST /api/delivery/tarragona`

El local del JSON no se usa. El precio es de la cadena, así que queda como:

- `Muestra · PedidosYa`
- `Muestra · Uber`
- `Muestra · Rappi`
- `Muestra · Web`

Reemplaza solo ese canal en la semana. No borra las otras apps ni el KFC ya cargado.

Condiciones:

- `brand` es `tarragona`, o viene vacío.
- `aggregator`: `pedidosya`, `ubereats`, `uber`, `rappi` o `web`.
- `scraped_at` o `run_id` empieza con `AAAA-MM-DD`. La semana del tablero es el lunes de esa fecha. Un jueves 26 entra en la semana del lunes 23.
- `items` trae al menos un producto con `name` y `price_clp` mayor que 0. Si `available` es `false`, se omite.
- `has_offer` u `offer_label` marcan promoción. La categoría de la app no cuenta como promoción.

```json
{
  "scraped_at": "2026-12-14T10:41:34-03:00",
  "aggregator": "pedidosya",
  "brand": "tarragona",
  "store": { "store_name": "Tarragona Líder Velásquez" },
  "items": [
    {
      "name": "Combo Bowl 8 Filetillos",
      "category": "Los Elegidos",
      "price_clp": 10000,
      "original_price_clp": 12000,
      "has_offer": false,
      "offer_label": null,
      "description": "8 Filetillos, 2 Papas Regulares",
      "available": true
    }
  ]
}
```

Respuesta:

```json
{
  "ok": true,
  "semana": "2026-12-14",
  "canal": "pedidosya",
  "local": "Muestra · PedidosYa",
  "productos": 80,
  "promociones": 19
}
```

## KFC

`POST /api/delivery/kfc`

El local es `store.store_name`. Se quita un ` - ` suelto: `KFC - Guardia Vieja` queda `KFC Guardia Vieja`. Si falta el nombre, responde 400.

Reemplaza solo ese local en ese canal. No borra las otras tiendas KFC ni el menú Tarragona.

Mismas condiciones de fecha, agregador e ítems. `brand` es `kfc`.

```json
{
  "scraped_at": "2026-12-14T10:41:34-03:00",
  "aggregator": "pedidosya",
  "brand": "kfc",
  "store": { "store_name": "KFC Ejército", "commune": "Santiago" },
  "items": [
    {
      "name": "Combo 4 Strips con empanadas",
      "category": "Promos por solo...",
      "price_clp": 6000,
      "original_price_clp": 10500,
      "has_offer": true,
      "offer_label": "43% OFF",
      "description": "4 Chicken strips, papa frita regular, 4 empanadas",
      "available": true
    }
  ]
}
```

Respuesta:

```json
{
  "ok": true,
  "semana": "2026-12-14",
  "canal": "pedidosya",
  "local": "KFC Ejército",
  "productos": 44,
  "promociones": 12
}
```

Después de cada carga se vuelven a proponer los pares de nombre y de piezas. Un par ya confirmado o denegado no se reabre.

## Dónde queda

Todo en un solo archivo: `data/db-delivery.json`. Dentro del contenedor es `/data/db-delivery.json`.

- Menú de la semana: `collections.semanas["AAAA-MM-DD"]`.
- Tabla de pares (exacto, medio, bajo, confirmado, denegado): `docs["equivalencias/delivery"]`.
- Lo que usa la diferencia: `docs["equivalencias/kfc_tga"]`.
- Precio Tarragona de esa semana: `collections.semanas["AAAA-MM-DD"].precios_tarragona`.

El JSON original del scrape no se guarda. Solo entra lo normalizado (nombre, precio, descripción, canal y local).
