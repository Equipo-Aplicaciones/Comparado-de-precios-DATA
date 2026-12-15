# Monitoreo de Precios de la Competencia — Tarragona

Dashboard semanal de precios de KFC (y otras marcas) a partir de las fotos de menuboards que toman los locales Tarragona.
Esta versión publica el dashboard **aprobado por el área de Data** y agrega la lectura automática de fotos desde SharePoint con Claude.

- Guía para subir fotos: [docs/GUIA-CARGA-FOTOS.md](docs/GUIA-CARGA-FOTOS.md)
- Contexto para desarrollo: [CLAUDE.md](CLAUDE.md)

## Cómo funciona

```
SharePoint (Menu_tiendas / Documentos / Monitoreo de Precios / Lider Puente Alto / 2026 / 11 Noviembre / Semana 3 / IMG-20261117-WA0003.jpg)
      │  Microsoft Graph (solo lectura)
      ▼
Botón "Procesar fotos SharePoint" (editores)  ──►  servidor Node (Docker, 127.0.0.1:3100)
      │                                                 │ 1. local = carpeta raíz; semana = año/mes/semana
      │                                                 │    precio Tarragona y pares = Equivalencias (planilla/*.xlsx)
      │                                                 │ 2. descarga, detecta fotos repetidas
      │                                                 │ 3. Claude lee precios + confianza
      │                                                 │ 4. calcula Menú Precio, fotos por local
      │                                                 │ 5. Claude redacta borradores de hallazgos/conclusiones
      ▼                                                 ▼
Dashboard aprobado (mismas 7 páginas, sin cambios)  ◄── data/db.json + data/blobs/*.jpg
      │
Cloudflare Tunnel → https://monitorprecios.tarrainnova.cloud
```

**Regla:** Claude solo lee fotos y redacta textos. Todos los indicadores los calcula la página, igual que en el piloto.

## Instalación en el VPS

```bash
cd /opt/monitor-precios
cp .env.example .env            # completar (ver abajo)
sudo chown -R 1000:1000 data    # el contenedor corre como usuario node (uid 1000)
docker compose up -d --build
curl -s http://127.0.0.1:3100/health
```

> **Datos del piloto:** `public/index.html` y `data/` ya vienen generados desde `original/Monitor2.html` con
> `node scripts/preparar.js` (3 semanas, correcciones, maestro de 102 locales, equivalencias y 146 fotos).
> Si se recibe una versión nueva del HTML aprobado, reemplazar `original/Monitor2.html` y ejecutar
> `docker run --rm -v "$PWD":/app -w /app node:20-alpine node scripts/preparar.js` y luego `docker compose up -d --build`:
> regenera `public/index.html` y **no toca** `data/` si ya existe.

### Usuarios

Ingreso con Microsoft 365 (SSO, correos @tarragona.cl). Solo entran los usuarios registrados y activos.
Se administran en **/admin** (botón **Usuarios** del dashboard, solo administradores). Los correos de `SSO_ADMINS` son administradores fijos.

- **administrador**: todo lo del editor + gestión de usuarios y auditoría.
- **editor**: corrige lecturas (página 4), aprueba hallazgos/conclusiones y ve el botón de SharePoint.
- **lector**: solo mira.

Consola (emergencias): `docker compose exec app node usuarios.js listar | sso <correo> <rol> "Nombre" | desactivar <correo>`.
Configuración de Entra y Cloudflare: `docs/PASO-A-PASO.md` (A6b y A8).

### Conexión a SharePoint (Microsoft Graph)

Variables en `.env`: `GRAPH_TENANT_ID`, `GRAPH_CLIENT_ID`, `GRAPH_CLIENT_SECRET` (los datos de conexión que ya existen),
`SP_HOSTNAME=tarragonachile.sharepoint.com`, `SP_SITE_PATH=/sites/Menu_tiendas`, `SP_FOLDER=Monitoreo de Precios`.

La aplicación de Entra ID necesita **permiso de aplicación** (no delegado) de lectura:
- Recomendado: **`Sites.Selected`** + conceder `read` solo al sitio `Menu_tiendas` (lo hace un administrador de M365):
  ```
  POST https://graph.microsoft.com/v1.0/sites/{site-id}/permissions
  { "roles": ["read"], "grantedToIdentities": [{ "application": { "id": "<CLIENT_ID>", "displayName": "Monitoreo de Precios" } }] }
  ```
- Alternativa más amplia: `Sites.Read.All` (lee todos los sitios; evitar si se puede).

Prueba rápida: en el dashboard, botón **Procesar fotos SharePoint** → debe listar las carpetas de semana.

### Publicación (Cloudflare Tunnel, mismo método que comparador y reportes)

Cloudflare → Networks → Tunnels → (túnel existente) → Public Hostname → Add:
`monitor` · `tarrainnova.cloud` · HTTP · `localhost:3100`.
Ver `/opt/DOCUMENTACION-CLOUDFLARE-PROYECTOS.md`. El proceso de fotos corre en segundo plano, así que el límite de 100 s de Cloudflare no lo afecta.

## Variables de comportamiento

| Variable | Valores | Efecto |
|---|---|---|
| `ANTHROPIC_MODEL` | `claude-opus-5-5` (por defecto) | Modelo que lee las fotos |
| `ANTHROPIC_EFFORT` | `high` (por defecto) | Profundidad de razonamiento |
| `LECTURA_ZOOM` | `si` / `no` | Envía, además de la foto, dos mitades ampliadas para la letra chica (≈3× costo de imagen) |
| `PRECIO_TARRAGONA` | `planilla` (por defecto) / `fotos` | Página 5: usar el precio de la planilla de equivalencias (como se aprobó) o el que muestran las TV Tarragona fotografiadas (`tarra_*`), con la planilla de respaldo |

## Costos (estimación)

Con Opus 5.5 (US$4 / US$20 por millón de tokens de entrada / salida) y zoom activado, cada foto cuesta del orden de
US$0,05–0,10. Una semana como la del 26 de octubre (65 fotos) ≈ US$4–7. Sin zoom baja cerca de la mitad.
Recomendado: tope de gasto mensual en la consola de Anthropic.

## Respaldo

Todo el estado está en `data/` (`db.json`, `blobs/`, `users.json`, `ultimo-proceso.json`). Respaldar esa carpeta.
