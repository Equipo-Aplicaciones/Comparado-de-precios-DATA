# Paso a paso: configuración, app de captura y automatización

> **Actualización nov-2026:** se descartó la app de Power Apps (Parte B). Las fotos llegan por WhatsApp a Marketing, que las guarda en
> `Monitoreo de Precios/<Local>/<Año>/<Mes>/<Semana>/`. Ver [GUIA-CARGA-FOTOS.md](GUIA-CARGA-FOTOS.md). La Parte A sigue vigente.

Flujo final recomendado:

```
Local (celular)                 Power Automate                 SharePoint Menu_tiendas                  Servidor (VPS)
App "Monitoreo de Precios"  →   "Monitoreo - Subir foto"   →   Documentos/Monitoreo de Precios/    →   todos los días 21:00: lee fotos nuevas
elige local, marca, tipo,       arma nombre y carpeta          2026-11-09/kfc_t045_menu_2_143205.jpg    lunes 07:00: cierra la semana anterior
pantalla y toma la foto         de la semana                                                            + botón manual en el dashboard
```

---

## Parte A. Completar el `.env`

### A1. Crear el archivo

```bash
cd /opt/monitor-precios
cp .env.example .env
chmod 600 .env
nano .env
```

### A2. `SESSION_SECRET`

```bash
openssl rand -hex 32
```
Pegar el resultado: `SESSION_SECRET=4f9c…` (64 caracteres).

### A3. `ANTHROPIC_API_KEY`

1. Entrar a https://console.anthropic.com → **Settings → Workspaces** → crear un workspace `Monitoreo de Precios` (separa el costo del comparador).
2. **Settings → Limits** del workspace: fijar un **tope de gasto mensual** (ej. US$60).
3. **API Keys → Create Key** en ese workspace → copiar (se muestra una sola vez): `ANTHROPIC_API_KEY=sk-ant-…`
4. Dejar `ANTHROPIC_MODEL=claude-opus-5-5`, `ANTHROPIC_EFFORT=high`, `ANTHROPIC_FALLBACKS=default`, `LECTURA_ZOOM=si`.

### A4. Datos de Microsoft Graph (`GRAPH_*`)

El servidor entra a SharePoint **como aplicación** (sin usuario), por eso necesita **permisos de aplicación**.
Si la conexión que ya tienen es un login de usuarios (como la del portal de reportes, `ENTRA_*`), **no sirve**: usa permisos delegados.
Recomendado: un registro de aplicación propio para esto.

1. https://entra.microsoft.com → **Aplicaciones → Registros de aplicaciones → Nuevo registro**
   - Nombre: `Monitoreo de Precios - lector SharePoint` · Cuentas: solo este directorio · sin URI de redirección → **Registrar**.
2. En **Información general** copiar:
   - *Id. de directorio (inquilino)* → `GRAPH_TENANT_ID=`
   - *Id. de aplicación (cliente)* → `GRAPH_CLIENT_ID=`
3. **Certificados y secretos → Nuevo secreto de cliente** (vigencia 12 o 24 meses; anotar la fecha de vencimiento) → copiar el **Valor** (no el Id.) → `GRAPH_CLIENT_SECRET=`
4. **Permisos de API → Agregar un permiso → Microsoft Graph → Permisos de aplicación → `Sites.Selected`** → **Conceder consentimiento de administrador**.
5. Dar permiso de **lectura solo al sitio Menu_tiendas** (lo hace un administrador de SharePoint/M365). Con PnP PowerShell:
   ```powershell
   Connect-PnPOnline -Url https://tarragonachile.sharepoint.com/sites/Menu_tiendas -Interactive -ClientId <app-de-admin-PnP>
   Grant-PnPAzureADAppSitePermission -AppId <GRAPH_CLIENT_ID> -DisplayName "Monitoreo de Precios" -Site https://tarragonachile.sharepoint.com/sites/Menu_tiendas -Permissions Read
   ```
   O con Graph Explorer (admin con `Sites.FullControl.All`):
   ```
   GET  https://graph.microsoft.com/v1.0/sites/tarragonachile.sharepoint.com:/sites/Menu_tiendas      → copiar "id"
   POST https://graph.microsoft.com/v1.0/sites/{id}/permissions
        {"roles":["read"],"grantedToIdentities":[{"application":{"id":"<GRAPH_CLIENT_ID>","displayName":"Monitoreo de Precios"}}]}
   ```
   (Más simple pero más amplio: `Sites.Read.All`, que lee **todos** los sitios. Evitarlo si se puede.)

### A5. Ubicación en SharePoint

```
SP_HOSTNAME=tarragonachile.sharepoint.com
SP_SITE_PATH=/sites/Menu_tiendas
SP_LIBRARY=                      ← vacío si es la biblioteca "Documentos" (URL .../Shared%20Documents)
SP_FOLDER=Monitoreo de Precios
```
En el sitio, **Documentos → Nuevo → Carpeta → `Monitoreo de Precios`**. Si la biblioteca tiene otro nombre (ej. "Fotos Menu"), ponerlo en `SP_LIBRARY`.

### A6. Comportamiento

```
PRECIO_TARRAGONA=planilla        ← "fotos" solo cuando Data lo apruebe
AUTO_PROCESAR=lunes 22:00          ← semanal: cierra la semana anterior; con lote queda listo el martes AM
LECTURA_PARALELO=3               ← solo modo directo
LECTURA_MODO=lote                ← lote = Batch API, 50% más barato (resultado en minutos, máx. 24 h) · directo = inmediato
LOTE_MB=100
```
Costo de referencia (medido 2026-11-18 en lote, Opus 5.5, esfuerzo alto, con acercamientos y catálogo): ~8.500 tokens de entrada
+ ~1.200 de salida por foto ≈ USD 0,029 → 120 locales × 5 fotos/semana ≈ USD 17,5/semana, ≈ USD 76/mes (≈ 25 M tokens/mes).
Límite de gasto mensual sugerido en la Console (workspace "Monitor de precios"): USD 100 (alerta en USD 80).

### A6b. Ingreso con Microsoft 365 (SSO) y usuarios

Se usa **la misma App registration de SharePoint** (`GRAPH_*`); no hace falta crear otra.

1. https://entra.microsoft.com → **Aplicaciones → Registros de aplicaciones →** `Monitoreo de Precios - lector SharePoint`
2. **Autenticación → Agregar una plataforma → Web** → URI de redirección (exacta, sin barra final):
   ```
   https://monitorprecios.tarrainnova.cloud/auth/callback
   ```
   - URL de cierre de sesión del canal frontal: `https://monitorprecios.tarrainnova.cloud/login`
   - **No** marcar "Tokens de acceso" ni "Tokens de id" (flujo implícito): se usa código + PKCE.
   → **Configurar / Guardar**.
3. **Permisos de API**: debe estar `Microsoft Graph → User.Read` (delegado, viene por defecto). Si no está, agregarlo junto a
   `openid`, `profile`, `email` (delegados) y **Conceder consentimiento de administrador**. `Sites.Selected` se mantiene igual.
4. En `.env`:
   ```
   BASE_URL=https://monitorprecios.tarrainnova.cloud
   SSO_DOMINIOS=tarragona.cl
   SSO_ADMINS=jgarcia@tarragona.cl            ← administradores fijos, separados por coma
   LOGIN_CLAVE=0                              ← sin usuario/clave; solo Microsoft
   ```
5. Solo entran los correos registrados y activos. El administrador los agrega en **https://monitorprecios.tarrainnova.cloud/admin**
   (botón **Usuarios** en la barra del dashboard): correo, nombre y rol (**lector** solo mira · **editor** corrige, aprueba y procesa
   fotos · **administrador** además gestiona usuarios). Desactivar o eliminar cierra la sesión de esa persona de inmediato.
   Todo queda en la auditoría (`data/auditoria.jsonl`).
   Emergencia por consola: `docker compose exec app node usuarios.js sso nombre@tarragona.cl admin "Nombre"`.

| Error al ingresar | Causa |
|---|---|
| `AADSTS50011` (página de Microsoft) | La URI de redirección no es exactamente `https://monitorprecios.tarrainnova.cloud/auth/callback`. |
| "Tu cuenta no tiene acceso…" | El correo no está en /admin o está desactivado. |
| "Solo cuentas corporativas…" | Correo fuera de `SSO_DOMINIOS`. |
| "El ingreso expiró…" | Se demoró más de 10 min o se abrió en otra pestaña; reintentar. |

### A7. Probar y levantar

```bash
sudo chown -R 1000:1000 data
docker compose build
docker compose run --rm app node scripts/probar-conexiones.js     # debe terminar en "Todo listo."
docker compose up -d
curl -s http://127.0.0.1:3100/health                              # {"ok":true}
docker compose logs --tail 20 app                                 # "Ingreso con Microsoft activo (…/auth/callback)"
```

### A8. Publicar

Cloudflare (dash.cloudflare.com) → **Zero Trust → Networks → Tunnels →** `reportes-tunnel` → **Configure → Public Hostname → Add a public hostname**:

| Campo | Valor |
|---|---|
| Subdomain | `monitorprecios` |
| Domain | `tarrainnova.cloud` |
| Path | (vacío) |
| Service Type | `HTTP` |
| URL | `localhost:3100` |

Guardar. Cloudflare crea solo el CNAME (nube naranja). Revisar en **DNS → Records** que no exista un registro A/CNAME viejo
`monitorprecios`. Abrir https://monitorprecios.tarrainnova.cloud → debe mostrar "Ingresar con Microsoft".

---

## Parte B. App de captura en Power Apps

Licencias: usa solo conectores **estándar** (SharePoint, Power Apps, Office 365 Users), incluidos en la mayoría de las licencias Microsoft 365 empresariales. Verificar con TI que los usuarios de locales tengan Power Apps habilitado.

### B1. Lista "Locales Monitoreo" en SharePoint

1. Sitio Menu_tiendas → **Nuevo → Lista → Desde CSV** → subir `docs/locales-powerapps.csv` (102 locales; separador `;`).
2. Dejar **todas las columnas como texto** (las fórmulas de abajo comparan `"Si"` / `"No"`). `CorreoEncargado`: correo de quien saca la foto en ese local (opcional).
3. Completar `CorreoEncargado` para que la app abra con el local ya elegido.

`Codigo` (t001…t102) es lo que va en el nombre del archivo: no tiene tildes ni espacios y el servidor lo reconoce.

### B2. Flujo "Monitoreo - Subir foto" (Power Automate)

Crearlo con una **cuenta de servicio** (ej. monitoreo@tarragona.cl) con permiso de edición en la carpeta: los locales **no** necesitan permiso de escritura en SharePoint, el flujo escribe con la conexión de esa cuenta.

1. https://make.powerautomate.com → **Crear → Flujo de nube instantáneo** → desencadenador **Power Apps (V2)**.
2. Entradas del desencadenador, **en este orden**:
   | Tipo | Nombre |
   |---|---|
   | Archivo | `Foto` |
   | Texto | `Codigo` (ej. t045) |
   | Texto | `Marca` (kfc / tarra) |
   | Texto | `Tipo` (menu / lienzo / promo / totem) |
   | Número | `Pantalla` |
3. **Redactar** · nombre `AhoraChile`:
   ```
   convertFromUtc(utcNow(), 'Pacific SA Standard Time')
   ```
4. **Redactar** · nombre `Lunes` (lunes de la semana actual):
   ```
   formatDateTime(addDays(outputs('AhoraChile'), mul(-1, mod(add(dayOfWeek(outputs('AhoraChile')), 6), 7))), 'yyyy-MM-dd')
   ```
5. **Redactar** · nombre `NombreArchivo`:
   ```
   concat(toLower(triggerBody()?['text_1']), '_', toLower(triggerBody()?['text']), '_', toLower(triggerBody()?['text_2']), '_', string(triggerBody()?['number']), '_', formatDateTime(outputs('AhoraChile'), 'HHmmss'), '.jpg')
   ```
   (Los nombres internos `text`, `text_1`… dependen del orden en que se crearon las entradas: elegirlos desde **Contenido dinámico** en vez de escribirlos.)
   Resultado: `kfc_t045_menu_2_143205.jpg`. La hora al final evita que una segunda foto de la misma pantalla reemplace a la primera.
6. **SharePoint → Crear archivo**:
   - Dirección del sitio: `Menu_tiendas`
   - Ruta de la carpeta: `/Shared Documents/Monitoreo de Precios/@{outputs('Lunes')}` (en la biblioteca "Documentos" la ruta interna es `Shared Documents`)
   - Nombre de archivo: `@{outputs('NombreArchivo')}`
   - Contenido del archivo: **Foto** (contenido del archivo del desencadenador)
   La carpeta de la semana se crea sola la primera vez. Probar el flujo una vez para confirmarlo.
7. **Responder a una aplicación o flujo de Power Apps** → salida Texto `archivo` = `@{outputs('NombreArchivo')}`.
8. Guardar.

### B3. La app (lienzo, formato teléfono)

https://make.powerapps.com → **Crear → Aplicación de lienzo en blanco → Teléfono** → nombre `Monitoreo de Precios`.

**Datos:** agregar la lista `Locales Monitoreo`, el conector **Office 365 Users** y el flujo (**Power Automate → Agregar flujo → Monitoreo - Subir foto**).

**App.OnStart**
```
Set(varMiLocal, LookUp('Locales Monitoreo', CorreoEncargado = User().Email));
ClearCollect(colEnviadas, Blank())
```

**Pantalla única: controles**

| Control | Propiedades |
|---|---|
| `ddLocal` (Cuadro combinado) | Items: `Filter('Locales Monitoreo', Activo = "Si")` · DisplayFields: `["Title"]` · SearchFields: `["Title","IDK"]` · DefaultSelectedItems: `If(!IsBlank(varMiLocal), [varMiLocal])` |
| `rdMarca` (Radio) | Items: `If(ddLocal.Selected.TieneKFC = "Si", ["KFC","Tarragona"], ["Tarragona"])` · Default: `"KFC"` |
| `rdTipo` (Radio) | Items: `["Pantalla de menú","Lienzo","Promoción","Tótem"]` · Default: `"Pantalla de menú"` |
| `ddPantalla` (Desplegable) | Items: `[1,2,3,4,5,6,7,8]` · Visible: `rdTipo.Selected.Value = "Pantalla de menú"` |
| `addFoto` (**Agregar imagen**, no "Cámara") | abre la cámara nativa del teléfono, con resolución completa (el control Cámara saca fotos de baja resolución y la letra chica no se lee) |
| `lblAyuda` (Etiqueta) | Text: `"Foto de frente, pantalla completa y sin reflejos. Una foto por pantalla."` |
| `btnEnviar` (Botón) | DisplayMode: `If(IsBlank(ddLocal.Selected) Or IsBlank(addFoto.Media), DisplayMode.Disabled, DisplayMode.Edit)` |

**btnEnviar.OnSelect**
```
Set(varEnviando, true);
Set(varRes,
  'Monitoreo-Subirfoto'.Run(
    { file: { name: "foto.jpg", contentBytes: addFoto.Media } },
    ddLocal.Selected.Codigo,
    If(rdMarca.Selected.Value = "KFC", "kfc", "tarra"),
    Switch(rdTipo.Selected.Value, "Pantalla de menú", "menu", "Lienzo", "lienzo", "Promoción", "promo", "totem"),
    If(rdTipo.Selected.Value = "Pantalla de menú", ddPantalla.Selected.Value, 0)
  )
);
Collect(colEnviadas, { Hora: Now(), Detalle: rdMarca.Selected.Value & " · " & rdTipo.Selected.Value & If(rdTipo.Selected.Value = "Pantalla de menú", " " & ddPantalla.Selected.Value, "") });
Set(varEnviando, false);
Notify("Foto enviada ✔ " & varRes.archivo, NotificationType.Success);
Reset(addFoto);
If(rdTipo.Selected.Value = "Pantalla de menú", Reset(ddPantalla); Select(ddPantalla))
```
(Reemplazar `'Monitoreo-Subirfoto'` por el nombre exacto con que aparece el flujo en la app.)

**galEnviadas** (Galería vertical): Items `SortByColumns(colEnviadas, "Hora", SortOrder.Descending)`, muestra lo enviado en la sesión, para que el local vea qué pantallas ya fotografió.

### B4. Publicar la app a los locales

1. **Archivo → Guardar → Publicar**.
2. **Compartir** con un grupo de Microsoft 365 / seguridad (ej. `Locales Tarragona`), rol Usuario. Al compartir, aceptar que use la conexión del flujo.
3. Los locales instalan **Power Apps** (App Store / Google Play), entran con su cuenta @tarragona.cl y la app aparece en la lista. Opcional: agregarla como pestaña en Teams.
4. Prueba piloto con 3 locales una semana antes de abrirla a todos.

---

## Parte C. Automatización y seguimiento

1. **Servidor**: `AUTO_PROCESAR=lunes 22:00          ← semanal: cierra la semana anterior; con lote queda listo el martes AM`. Cada noche se leen las fotos nuevas de la semana (el dashboard queda al día); el lunes se cierra la semana anterior con los textos borrador. El botón queda para casos puntuales.
2. **Recordatorio a locales (opcional, Power Automate programado, miércoles 12:00)**:
   - *SharePoint → Obtener archivos (solo propiedades)* de `Monitoreo de Precios/<lunes>` → extraer el código del nombre (`split(Name,'_')[1]`).
   - *SharePoint → Obtener elementos* de `Locales Monitoreo` con `Activo = Si` y `TieneKFC = Si`.
   - Filtrar los locales cuyo `Codigo` no aparece → *Teams: Publicar mensaje* en el canal de operaciones o correo a `CorreoEncargado` / `JefeZonal`.
3. **Revisión semanal (editores)**: lunes → página 4 (lecturas por revisar) → botón **Solo redactar hallazgos y conclusiones** → aprobar textos.

## ¿OneDrive o SharePoint?

Usar el **sitio SharePoint `Menu_tiendas`**, no el OneDrive personal de alguien: el OneDrive depende de una persona (si se va, se pierde), y para que el servidor lo lea habría que darle permiso sobre los archivos de todos los usuarios (`Files.Read.All`), mucho más amplio que leer un sitio. Desde la app da lo mismo para el local: el flujo guarda donde corresponde.
