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
3. Para una base nueva, ejecutá `npm run db:migrate` con una conexión que tenga permiso para aplicar las migraciones. Para recuperar la demostración, aplicá primero la sección de restauración sobre una base vacía.
4. Ejecutá `node --env-file=.env apps/api/dist/server.js`. Comprobá `/health/ready` y abrí `/gestion`, `/portal` o `/tienda` en el mismo origen.

Para desarrollar, ejecutá `npm run dev` con `APP_ORIGIN` configurado al origen de Vite, normalmente `http://localhost:5173`.

## Recuperar la demostración

Cuando el respaldo esté disponible, extraé el ZIP. Creá una base vacía en PostgreSQL 17 y el rol `f02_app` si aún no existe. Restaurá el archivo con `pg_restore --exit-on-error --no-owner --dbname=NOMBRE_DE_LA_BASE reinventarse-presentacion.dump` mediante una cuenta con permisos de restauración. Usá esa misma base al ejecutar `npm run db:migrate` para comprobar y aplicar migraciones pendientes. La cuenta de ejecución requiere los permisos de aplicación y una credencial propia.

El respaldo SQL contiene las referencias de las fotos. Conservá las rutas de los objetos al cargar la carpeta `photos` en el almacenamiento privado configurado para la instancia. Verificá al menos una foto de Inventario y otra de Catálogo. Los archivos del respaldo y las fotos se incorporan en la fase siguiente.

## Credenciales e integraciones

| Integración | Configuración |
| --- | --- |
| Gestión y Portal de proveedoras | Firebase Authentication con Google. Configurá `FIREBASE_PROJECT_ID`, `FIREBASE_WEB_API_KEY`, `FIREBASE_WEB_APP_ID` y las credenciales de servidor por el mecanismo Application Default Credentials de Google, fuera de Git. El acceso depende también de la cuenta y del vínculo en la base. El servidor general de esta versión valida el proyecto Firebase de la aplicación. Para la revisión, provisioná accesos autorizados a una instancia de demostración o coordiná su puesta en marcha con quien administra Firebase. |
| Correo del Portal | `F09_GMAIL_CREDENTIALS_FILE` y `F09_GMAIL_SENDER`. El servidor general en desarrollo requiere el entorno externo de prueba y sus destinatarios autorizados para habilitar este servicio. |
| Confirmaciones de pedidos | `F11_ORDERS_MAIL_MODE=gmail`, `F11_GMAIL_CREDENTIALS_FILE` y `F11_GMAIL_SENDER`. El catálogo puede consultarse sin correo. La creación de pedidos públicos requiere un remitente configurado. |
| Fotografías | `F03_MEDIA_STORAGE_MODE` admite almacenamiento privado en Google Cloud Storage (`MEDIA_BUCKET`) o Supabase Storage (grupo de variables `SUPABASE_*` y `F03_SUPABASE_PROJECT_REF`). El modo de memoria es temporal en desarrollo. |
| Analítica de catálogo | `F08_GA_PROPERTY_ID`, `F08_GA_CREDENTIALS_FILE` y `F08_GA_CATALOG_AVAILABLE_FROM`. Los reportes internos consultan PostgreSQL y la analítica de visitas depende de GA4. |

La configuración para la defensa usa un arranque local específico con fotos en disco, buzón simulado y acceso acotado a servicios externos. Ese arranque depende de recursos privados de quien lo administra. Los archivos de credenciales, invitaciones y sesiones se suministran únicamente al operador autorizado mediante el mecanismo del servicio. El acceso del tribunal al sistema completo deberá verificarse en una instancia de demostración con sus permisos antes de la entrega final.

## Resolver inconvenientes

- Si la API informa un error de configuración, verificá el nombre del campo indicado, el puerto y que `APP_ORIGIN` coincida con el origen del navegador.
- Si `/health/ready` falla, verificá que PostgreSQL esté activo, que `DATABASE_URL` apunte a la instancia correcta y que se hayan aplicado las migraciones.
- Si Google indica que el dominio no está autorizado, revisá en Firebase los dominios del origen elegido y que la cuenta esté habilitada en esa instancia.
- Si faltan fotos o mensajes, verificá la configuración del almacenamiento privado o del remitente antes de probar el flujo.
