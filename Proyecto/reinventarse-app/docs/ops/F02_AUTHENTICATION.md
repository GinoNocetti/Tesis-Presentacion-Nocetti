# F02 — acceso inicial y recuperación administrativa

Este procedimiento solo aplica a la demo de Reinventarse y al proyecto Firebase `reinventarse---demo`. El proyecto anterior no es un destino válido. No usar cuentas de negocio, contraseñas locales ni datos reales.

## Modelo de acceso

1. Firebase Authentication acepta Google. El backend verifica el ID token con comprobación de revocación y verifica que el proveedor sea `google.com` y el correo esté confirmado.
2. PostgreSQL vincula el UID de Firebase a una cuenta local de personal. Tener una cuenta Google no basta para entrar; la aplicación no crea personal automáticamente.
3. Solo la Socia administra personal. Las empleadas reciben solo capacidades asignables. El servidor valida cada solicitud; ocultar una pantalla no otorga ni quita permisos.
4. La sesión de aplicación usa un secreto aleatorio opaco; PostgreSQL conserva su SHA-256, no el valor de la cookie. El navegador no persiste autenticación en localStorage ni sessionStorage.
5. F02 no habilita acciones comerciales ni financieras.

## Configuración de la primera Socia

Precondiciones: confirmar con la responsable qué identidad Google es la primera Socia; comprobar que esa identidad ya inició sesión en Firebase Demo y tiene correo verificado; aplicar las migraciones controladas; configurar una conexión local al entorno de prueba y credenciales Firebase Admin de alcance mínimo. El bootstrap se ejecuta desde un terminal autorizado, no desde una ruta HTTP.

En PowerShell, solicitar el correo de forma interactiva para que no quede escrito en el historial de comandos:

```powershell
$env:F02_BOOTSTRAP_CONFIRM_PROJECT_ID = "reinventarse---demo"
$env:F02_BOOTSTRAP_EMAIL = Read-Host "Correo Google verificado de la primera Socia"
npm run auth:bootstrap
Remove-Item Env:F02_BOOTSTRAP_CONFIRM_PROJECT_ID, Env:F02_BOOTSTRAP_EMAIL
```

El proceso falla si el proyecto no coincide, si Firebase no encuentra una identidad Google habilitada/verificada o si ya existe cualquier cuenta local de personal. Es transaccional, no tiene modo de agregar una segunda Socia y deja una entrada de auditoría con actor nulo para representar la operación fuera de HTTP. No registrar el correo, UID, token ni credenciales en evidencia.

## Recuperación de una Socia previamente vinculada

Si otra Socia conserva acceso, debe usar la pantalla de administración para rehabilitar la cuenta o ajustar su vinculación. Si la identidad Google está bloqueada en Firebase, la titular de la cuenta debe recuperar primero el acceso con Google y una persona responsable habilita de nuevo el proveedor solo en Firebase Demo.

Si no queda una Socia operativa, la responsable del proyecto debe aprobar la operación. En un equipo controlado con acceso a Firebase Admin y a la base de demo, el comando siguiente **solo** rehabilita una cuenta que ya estaba vinculada al mismo UID/email y cuyo rol almacenado ya era `socia`; no crea una cuenta ni promociona una empleada. Revoca todas las sesiones previas y agrega auditoría de recuperación con actor nulo. Luego la Socia inicia sesión de nuevo.

```powershell
$env:F02_RECOVERY_CONFIRM_PROJECT_ID = "reinventarse---demo"
$env:F02_RECOVERY_APPROVAL = "I_HAVE_VERIFIED_IDENTITY_AND_OWNER_APPROVAL"
$env:F02_RECOVERY_EMAIL = Read-Host "Correo de la Socia previamente vinculada"
npm run auth:recover-socia
Remove-Item Env:F02_RECOVERY_CONFIRM_PROJECT_ID, Env:F02_RECOVERY_APPROVAL, Env:F02_RECOVERY_EMAIL
```

Si el comando informa que no existe una Socia vinculada, que la cuenta ya está habilitada, que la identidad no está verificada o que el rol no es Socia, detenerse. No insertar, promocionar ni vincular por correo con SQL improvisado. Escalar a la responsable y revisar Firebase UID, rol local, estado y auditoría en una sesión técnica controlada.

## Acceso de emergencia y revocación

- No existe una contraseña maestra, usuario predeterminado ni ruta pública de soporte.
- Para revocar de inmediato una identidad comprometida, una Socia debe deshabilitar la cuenta local y la persona responsable debe deshabilitar el usuario Google correspondiente en el proyecto Demo. Las sesiones locales se revocan al deshabilitar la cuenta; el control Firebase hace fallar la renovación de sesiones.
- Para una pérdida total del acceso Socia, usar el procedimiento anterior solo después de confirmar la identidad fuera de banda y obtener aprobación explícita de la responsable. Conservar la auditoría generada; no compartir claves, códigos ni enlaces de sesión.
- Rotar/revocar cualquier credencial técnica comprometida en el proveedor que la emitió y actualizar el Secret File del servicio antes de reanudar la demo. No copiar credenciales a GitHub, tickets, logs o este runbook.

## SEC-F00-01

El proyecto anterior mantiene un riesgo residual aceptado, no remediado, para identidades sintéticas de prueba. Esta fase solo usa `reinventarse---demo`. No habilitar usuarios reales, contraseñas reales o autenticación de producción con el proyecto afectado; revisar la excepción el 17/11/2026 o antes si cambian las condiciones.
