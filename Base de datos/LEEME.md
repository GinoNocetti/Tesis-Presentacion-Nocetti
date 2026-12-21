# Base de presentación de Reinventarse

`Base-presentacion-Reinventarse.zip` contiene una copia portable del conjunto de demostración que está cargado en Render, verificado el 21/12/2026. Permite crear la base local con los mismos datos comerciales y conserva las 46 fotografías asociadas.

La copia incluye 47 tablas, 737 filas, 3 secuencias y 25 migraciones. Conserva proveedoras, las 60 prendas, tarifas, promociones, ventas, pedidos, saldos, movimientos e historial. Se quitaron las cinco sesiones administrativas y se dejaron vacías las tablas de sesiones e invitaciones del portal. El paquete no contiene contraseñas de PostgreSQL, claves de servicios ni credenciales para acceder al despliegue.

## Contenido del ZIP

Extraerlo crea la carpeta `Entrega-base-presentacion` con:

- `reinventarse-presentacion.dump`: esquema, datos, restricciones, políticas y permisos de aplicación para PostgreSQL 17.
- `photos/inventory/...`: las 46 fotos, conservando las rutas referenciadas en la base.
- `manifest.json`: cantidades, versiones y huellas de los datos y archivos para comprobar la restauración.
- `restaurar.mjs`: crea y restaura una base local vacía, y después verifica el resultado.
- `LEEME.md`: esta guía.

El código fuente del restaurador se mantiene en `Proyecto/reinventarse-app/scripts/presentation-db.mjs`. Las migraciones están en `Proyecto/reinventarse-app/apps/api/src/database/migrations`.

## Requisitos

- Node.js 24.22.2, el mismo que utiliza la aplicación.
- Un servidor PostgreSQL 17 local y sus herramientas `psql`, `createdb` y `pg_restore`.
- Una cuenta administradora de ese PostgreSQL local. El restaurador exige esa cuenta para recuperar las tablas con seguridad por filas; la aplicación utiliza el rol restringido `f02_app`.

Docker Compose puede proporcionar el servidor. Desde `Proyecto/reinventarse-app`, ejecutar:

```powershell
docker compose up -d db
```

Ese servidor escucha en `127.0.0.1:54329`, con usuario `reinventarse` y contraseña `local-only-change-me`. Es la configuración de desarrollo de `compose.yaml`. También se puede usar una instalación propia de PostgreSQL 17 y su cuenta `postgres`; en ese caso, indicar su puerto y usuario al restaurador.

El restaurador no necesita `npm install`. Si el servidor corre en Docker, las herramientas cliente de PostgreSQL deben estar instaladas también en la computadora desde la que se ejecuta el script.

## Restaurar desde Windows

Desde la raíz del repositorio, extraer el ZIP:

```powershell
Expand-Archive -LiteralPath '.\Base de datos\Base-presentacion-Reinventarse.zip' -DestinationPath '.\Base de datos'
Set-Location '.\Base de datos\Entrega-base-presentacion'
```

Si ya existe una carpeta extraída, conservar cualquier trabajo propio y extraer el ZIP en otra carpeta nueva.

Para el PostgreSQL de Compose:

```powershell
$env:PG_BIN = 'C:\Program Files\PostgreSQL\17\bin'
$env:PGPASSWORD = 'local-only-change-me'
node .\restaurar.mjs --host 127.0.0.1 --port 54329 --user reinventarse --database reinventarse_presentacion
Remove-Item Env:\PGPASSWORD
```

Para una instalación propia, usar su contraseña local y sus parámetros. Por ejemplo:

```powershell
$env:PGPASSWORD = 'CONTRASEÑA_DE_TU_POSTGRES_LOCAL'
node .\restaurar.mjs --port 5432 --user postgres --database reinventarse_presentacion
Remove-Item Env:\PGPASSWORD
```

`PG_BIN` es opcional si las herramientas ya están en `PATH`. También puede usarse el archivo de contraseñas de PostgreSQL en lugar de `PGPASSWORD`.

## Restaurar desde Linux o macOS

Con Node y los clientes PostgreSQL en `PATH`, abrir una terminal dentro de `Entrega-base-presentacion`. Para el servidor de Compose:

```bash
export PGPASSWORD='local-only-change-me'
node ./restaurar.mjs --host 127.0.0.1 --port 54329 --user reinventarse --database reinventarse_presentacion
unset PGPASSWORD
```

Si se utiliza otra instalación, cambiar puerto, usuario y contraseña por los de esa instalación local.

## Qué comprueba el restaurador

Antes de conectarse valida el respaldo y cada fotografía. Acepta solamente direcciones de esta computadora y bases cuyo nombre comience con `reinventarse_presentacion` o `reinventarse_revision`.

Si la base no existe, la crea. Si existe y tiene objetos, se detiene sin sobrescribirlos: se puede elegir otro nombre con `--database reinventarse_presentacion_otra`. No elimina bases existentes. La importación se ejecuta en una sola transacción.

Al terminar compara las filas completas de las 47 tablas, las secuencias, las 25 migraciones y las 76 claves foráneas. También comprueba que `f02_app` pueda consultar los datos comerciales. El resultado esperado es:

```text
Verificación correcta: 47 tablas, 737 filas, 3 secuencias, 25 migraciones y 46 fotos. Permisos de f02_app comprobados.
```

Para repetir únicamente la comparación, antes de modificar los datos:

```powershell
node .\restaurar.mjs --port 54329 --user reinventarse --database reinventarse_presentacion --verify-only
```

Volver a proporcionar la contraseña local mediante `PGPASSWORD` o el archivo de contraseñas de PostgreSQL. Después de trabajar en el sistema, es normal que las huellas de la base ya no coincidan con el estado inicial.

## Usuario de ejecución de la aplicación

El restaurador crea `f02_app` si hace falta, sin habilitar su ingreso ni fijar una contraseña compartida. Si ya existe como rol restringido, conserva su configuración. Para habilitar una cuenta nueva, abrir `psql` con el administrador local y establecer una contraseña propia:

```powershell
& "$env:PG_BIN\psql.exe" -h 127.0.0.1 -p 54329 -U reinventarse -d reinventarse_presentacion
```

Dentro de `psql`:

```text
\password f02_app
ALTER ROLE f02_app LOGIN;
\q
```

Si el rol ya se usa en otras bases locales, conservar su contraseña actual. La instancia de Compose de este proyecto o una instancia separada permiten aislar la revisión.

En `Proyecto/reinventarse-app/.env`, configurar:

```dotenv
DATABASE_URL=postgresql://f02_app:TU_CONTRASEÑA_LOCAL@127.0.0.1:54329/reinventarse_presentacion
DATABASE_SSL_MODE=disable
```

Si la contraseña contiene caracteres especiales, codificarlos para su uso en la URL. Las credenciales locales se mantienen en `.env`.

Después de instalar las dependencias de la aplicación, desde `Proyecto/reinventarse-app` se puede comprobar la compatibilidad del esquema sin modificarlo:

```powershell
node --env-file=.env --import tsx apps/api/src/migrate.ts --check
```

Este paquete ya incluye todas las migraciones de la versión entregada. Ejecutar solamente las migraciones sobre una base vacía crea la estructura, pero no carga los datos de presentación.

## Fotografías y servicios del sistema

Las imágenes están incluidas como archivos. PostgreSQL contiene sus referencias; no contiene los JPEG. La restauración verifica que cada archivo exista y coincida con el manifiesto.

Para visualizarlas desde el servidor general, configurar su almacenamiento privado y cargar el contenido de `photos` conservando las claves `inventory/...`. La configuración actual del despliegue usa Google Cloud Storage. Copiar fotos a cualquier carpeta del equipo no configura por sí solo el servidor general.

El acceso Google de Gestión y Portal, el almacenamiento, el envío de correos y Google Analytics requieren la configuración de cada instancia. Sus credenciales se suministran al operador por separado. La base conserva la cuenta Socia vinculada; quien evalúe necesita una cuenta Google autorizada para Gestión.

La guía general de ejecución es `Proyecto/reinventarse-app/INSTALACION.md`. Los scripts históricos `thesis-presentation.*` dependen de recursos privados del entorno original y no son el procedimiento de restauración de este paquete.

Los datos corresponden a la fecha del respaldo. Las promociones, los vencimientos y los saldos habilitados se evalúan con la fecha real del equipo y pueden verse diferentes en una revisión posterior.
