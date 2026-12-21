# Instalar y ejecutar Reinventarse

Los comandos se ejecutan desde `Proyecto/reinventarse-app`. Se necesita Node.js 24.22.2, npm 11.19.1 y PostgreSQL 17. Docker Engine con Compose permite levantar PostgreSQL y construir la imagen. Se requiere conexión a Internet para la primera descarga de dependencias y para las integraciones externas.

## Reconstruir la aplicación

```powershell
npm ci
npm run build
```

La compilación genera la web en `apps/web/dist`, el servidor en `apps/api/dist` y el paquete de contratos en `packages/contracts/dist`. Desde la misma carpeta se puede construir una imagen con `docker build -t reinventarse:local .`. El servicio `app` del Compose está orientado a comprobaciones de producción. Para una prueba local por HTTP, usá el arranque de Node que figura a continuación.

## Preparar PostgreSQL y arrancar por HTTP local

1. Copiá `.env.example` a `.env`. Para servir la aplicación compilada en `http://localhost:3000`, configurá `NODE_ENV=development`, `APP_ORIGIN=http://localhost:3000` y `WEB_DIST_DIR=apps/web/dist`. Conservá los secretos en tu propia configuración local.
2. Ejecutá `docker compose up -d db`. Si usás el PostgreSQL de Compose, `DATABASE_URL` debe apuntar a la base local en el puerto 54329. Si usás otra instancia, indicá su URL y mantené una base separada para la demostración.
3. Para revisar el sistema con datos, restaurá el paquete según la sección siguiente y configurá su usuario `f02_app`. Para desarrollar desde una base vacía sin datos, ejecutá `npm run db:migrate` con una conexión que tenga permiso para aplicar las migraciones.
4. Ejecutá `node --env-file=.env apps/api/dist/server.js`. Comprobá `/health/ready` y abrí `/gestion`, `/portal` o `/tienda` en el mismo origen.

Para desarrollar, ejecutá `npm run dev` con `APP_ORIGIN` configurado al origen de Vite, normalmente `http://localhost:5173`.

## Recuperar la demostración

El archivo `Base de datos/Base-presentacion-Reinventarse.zip`, en la raíz de la tesis, contiene el esquema y los datos de presentación para PostgreSQL 17, las 46 fotos y un restaurador independiente. La [guía de la base](../../Base%20de%20datos/LEEME.md) detalla la extracción, conexión, permisos y verificación para Windows, Linux y macOS.

El restaurador crea una base local vacía, importa en una transacción y compara las 47 tablas, 737 filas, 3 secuencias, 25 migraciones y 76 claves foráneas. Verifica también las fotografías y las consultas del rol `f02_app`. No sobrescribe bases que ya tengan objetos. Para conectar la aplicación se habilita ese rol con una contraseña local propia, según la guía.

La copia fue preparada a partir del estado verificado de Render del 21/12/2026. Conserva los datos comerciales y su historial; excluye las sesiones de acceso. Incluye un manifiesto para detectar archivos incompletos o cambios en los datos. Tras restaurar, comprobar la versión sin modificar el esquema:

```powershell
node --env-file=.env --import tsx apps/api/src/migrate.ts --check
```

Las migraciones crean la estructura; el ZIP aporta los datos. No se necesitan las credenciales de PostgreSQL de Render para recuperar esta copia. Las credenciales de los servicios de cada instancia se configuran por separado.

PostgreSQL contiene las referencias a las fotos. Conservá las rutas `inventory/...` al cargar el contenido de `photos` en el almacenamiento privado configurado. El servidor general admite Google Cloud Storage o Supabase; copiar la carpeta al disco no habilita por sí solo su lectura desde la aplicación.

## Credenciales e integraciones

| Integración                     | Configuración                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gestión y Portal de proveedoras | Firebase Authentication con Google. Configurá `FIREBASE_PROJECT_ID`, `FIREBASE_WEB_API_KEY`, `FIREBASE_WEB_APP_ID` y las credenciales de servidor por el mecanismo Application Default Credentials de Google, fuera de Git. El acceso depende también de la cuenta y del vínculo en la base. El servidor general de esta versión valida el proyecto Firebase de la aplicación. Para la revisión, provisioná accesos autorizados a una instancia de demostración o coordiná su puesta en marcha con quien administra Firebase. |
| Correo del Portal               | `F09_GMAIL_CREDENTIALS_FILE` y `F09_GMAIL_SENDER`. El servidor general en desarrollo requiere el entorno externo de prueba y sus destinatarios autorizados para habilitar este servicio.                                                                                                                                                                                                                                                                                                                                      |
| Confirmaciones de pedidos       | `F11_ORDERS_MAIL_MODE=gmail`, `F11_GMAIL_CREDENTIALS_FILE` y `F11_GMAIL_SENDER`. El catálogo puede consultarse sin correo. La creación de pedidos públicos requiere un remitente configurado.                                                                                                                                                                                                                                                                                                                                 |
| Fotografías                     | `F03_MEDIA_STORAGE_MODE` admite almacenamiento privado en Google Cloud Storage (`MEDIA_BUCKET`) o Supabase Storage (grupo de variables `SUPABASE_*` y `F03_SUPABASE_PROJECT_REF`). El modo de memoria es temporal en desarrollo.                                                                                                                                                                                                                                                                                              |
| Analítica de catálogo           | `F08_GA_PROPERTY_ID`, `F08_GA_CREDENTIALS_FILE` y `F08_GA_CATALOG_AVAILABLE_FROM`. Los reportes internos consultan PostgreSQL y la analítica de visitas depende de GA4.                                                                                                                                                                                                                                                                                                                                                       |

Los scripts históricos `thesis-presentation.*` usan fotos en disco y recursos privados del entorno original. Para restaurar la base de esta entrega, usar el ZIP y su guía. El servidor general necesita la configuración Firebase y del almacenamiento de la instancia. El acceso del tribunal a Gestión requiere una cuenta Google autorizada; las claves de servidor se suministran al operador por separado y no se incluyen en el paquete de datos.

## Despliegue de la tesis: Render y Cloudflare Pages

`render.yaml`, en la raíz del repositorio, define un backend Docker y PostgreSQL 17, ambos gratuitos en Ohio. La base acepta solo conexiones privadas. Los recursos históricos no forman parte de este Blueprint. Render Postgres Free vence a los 30 días; requiere exportar los datos antes del vencimiento. No es una configuración de producción comercial.

Render entrega certificados autofirmados en PostgreSQL privado. Exclusivamente dentro de Render (`RENDER=true`) y para su hostname interno `dpg-*`, el arranque exige TLS con la semántica de libpq `sslmode=require`; ese enlace privado no verifica la cadena del certificado autofirmado. Los endpoints públicos conservan la verificación de certificados de la aplicación. La base permanece sin acceso público. Esta adaptación sigue la documentación de conexiones internas de Render y no cambia la configuración local ni la de otros proveedores.

En Pages, usar `Proyecto/reinventarse-app` como raíz, Node 24.22.2, npm 11.19.1, comando `npm run build:contracts && npm run build:web` y salida `apps/web/dist`. Configurar `API_ORIGIN` con el origen HTTPS del backend de Render. `functions/api/[[path]].js` reenvía únicamente `/api`, preservando cookies HttpOnly, origen y CSRF. El frontend sigue usando rutas relativas. Agregar el dominio definitivo de Pages a los dominios autorizados de Firebase Demo y configurar ese origen como `APP_ORIGIN` en Render.

El arranque `scripts/render-start.mjs` permite ejecutar las migraciones explícitamente en Render Free mediante `RUN_DATABASE_MIGRATIONS=true`. Crea el rol restringido `f02_app` antes de migrar para aplicar los permisos y políticas existentes. La conexión administradora de `DATABASE_URL` se reemplaza por la del rol de aplicación en el proceso del servidor. `DATABASE_APP_PASSWORD` y `SESSION_CSRF_SECRET` son secretos generados por Render. Después del primer despliegue, desactivar `RUN_DATABASE_MIGRATIONS`; reactivarlo únicamente para una entrega con migraciones revisadas y copia previa si ya hay datos.

Solo si la base no tiene personal, `F02_BOOTSTRAP_EMAIL` provisiona la primera Socia con identidad Google verificada en Firebase. No se cargan fixtures ni datos comerciales automáticamente. Quitar esa variable después de la inicialización.

Las credenciales existentes pueden inyectarse como secretos `FIREBASE_CREDENTIALS_BASE64`, `GMAIL_CREDENTIALS_BASE64` y `GA_CREDENTIALS_BASE64`. Base64 es transporte, no cifrado: los valores requieren la misma protección que el archivo original. El arranque los materializa con permisos privados en archivos temporales fuera del repositorio y no los pasa como variables al servidor. Gmail requiere además `F09_GMAIL_SENDER`, `F11_GMAIL_SENDER` y `F11_ORDERS_MAIL_MODE=gmail`. Las imágenes del despliegue usan `F03_MEDIA_STORAGE_MODE=gcs` y `MEDIA_BUCKET`. La navegación de Analytics se habilita con `F10_GA_NAVIGATION_ENABLED=true`, su identificador de medición y el secreto de Measurement Protocol. `F10_GA_TEST_NAVIGATION` queda reservado al ensayo local y no se combina con la habilitación del despliegue.

Verificar `/health/ready` directamente en Render, las rutas `/gestion`, `/portal` y `/tienda` en Pages, y la respuesta de `/api` a través de Pages. Comprobar el acceso autenticado con una cuenta autorizada antes de dar el despliegue por validado.

## Resolver inconvenientes

- Si la API informa un error de configuración, verificá el nombre del campo indicado, el puerto y que `APP_ORIGIN` coincida con el origen del navegador.
- Si `/health/ready` falla, verificá que PostgreSQL esté activo, que `DATABASE_URL` apunte a la instancia correcta y que se hayan aplicado las migraciones.
- Si Google indica que el dominio no está autorizado, revisá en Firebase los dominios del origen elegido y que la cuenta esté habilitada en esa instancia.
- Si faltan fotos o mensajes, verificá la configuración del almacenamiento privado o del remitente antes de probar el flujo.
