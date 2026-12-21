# Reinventarse para la presentación

La presentación corre en una sola instancia de Reinventarse. Los tres accesos comparten la base local `reinventarse_tesis` y las fotografías guardadas en este equipo.

| Entrada | Acceso |
| --- | --- |
| Gestión | [Inicio de sesión](http://localhost:43257/) · [Inicio de Gestión](http://localhost:43257/gestion) |
| Proveedoras | [Portal privado](http://localhost:43257/portal) |
| Visitantes | [Tienda pública](http://localhost:43257/tienda) y [carrito](http://localhost:43257/tienda/carrito) |

## Ingresar con Google

1. Abrí el inicio de Gestión en esta computadora y elegí **Ingresar con Google**. Usá la cuenta Socia designada en la configuración privada del proyecto.
2. Para activar el Portal, abrí el enlace guardado en `presentation-runtime/invitacion-portal.local.txt` en otro perfil de navegador o en una ventana privada. Ingresá con la cuenta secundaria de Google del proyecto. El enlace vincula esa identidad a la ficha ficticia de Malena Ferreyra y vence a las 24 horas. Después podés entrar desde el enlace habitual al Portal.
3. Si el enlace pendiente venció, emití otro con el comando de la sección siguiente. Si ya vinculaste el acceso, entrá directamente al Portal.

Mantené en privado la invitación, la configuración y los archivos de credenciales. Los correos de contacto de las proveedoras y compradores de la muestra usan direcciones ficticias.

## Inicio de Gestión

El Inicio está reservado a Socias. El menú y la redirección de `/gestion` usan el mismo orden de permisos para enviar al personal a su primer módulo habilitado. `GET /api/v1/management/home` requiere una sesión de Socia y devuelve 401 sin sesión o 403 para otros perfiles.

La consulta reúne en una misma lectura los 30 días locales de ventas vigentes, las últimas cinco ventas registradas, el saldo habilitado de Rendición y los pendientes de los módulos operativos. La pantalla selecciona localmente 7, 15 o 30 días, vuelve a consultar al entrar y se refresca mientras está abierta.

## Recorrido sugerido

1. En **Proveedoras**, consultá las cinco fichas y abrí la de Malena. Revisá un crédito de venta, un saldo anterior, una compra con saldo y un retiro. Luego mostrá su vista desde el Portal.
2. En **Inventario**, revisá las 26 prendas y sus fotos. Al preparar la muestra quedaron 10 publicadas, cuatro disponibles sin publicar, diez vendidas, una devuelta y una donada. En **Promociones** hay cuatro campañas, dos vigentes al preparar la muestra.
3. En **Historial de ventas**, filtrá por efectivo, transferencia o saldo. La muestra también incluye una compra mixta, una rectificación de precio, un cambio de prenda y una anulación. **Rendición** diferencia el saldo habilitado para retiro del saldo en espera.
4. En **Caja**, consultá el fondo inicial, los cobros, los dos retiros de proveedoras, el gasto, el aporte y el traslado interno. Mostrá luego los cinco estados efectivos de los pedidos. La tienda tiene prendas publicadas que podés agregar al carrito para crear un pedido nuevo.

## Arrancar y conservar la demostración

Con Docker Desktop abierto, ejecutá desde la raíz de `reinventarse-app`:

```powershell
& ./scripts/thesis-presentation.ps1 -Action Start
```

Usá `-Action Restart` para reiniciar solo la aplicación. Esto conserva la base, las fotos y los cambios de la presentación. Usá `-Action PortalInvitation` si necesitás volver a emitir la invitación pendiente del Portal.

La copia inicial incluye una exportación de la base y sus fotografías en `presentation-runtime/initial-state`. Restaurala únicamente por decisión expresa. El comando detiene la instancia, guarda una copia separada de lo que haya en ese momento y vuelve a arrancarla con la base inicial. Después de una restauración, emití una nueva invitación si querés volver a vincular el Portal.

```powershell
& ./scripts/thesis-presentation.ps1 -Action Restore -ConfirmRestore
```

## Integraciones

Google usa Firebase real y requiere Internet. Las fotos permanecen en el disco de esta computadora. Los indicadores y reportes internos leen la base local. El envío de eventos a Google Analytics está deshabilitado en la presentación.

El envío de correo requiere renovar el consentimiento de la casilla del proyecto. Los pedidos se registran y entregan su código en pantalla mientras el correo está pendiente de configuración. Una vez renovado el consentimiento, el entorno solo permite enviar a las cuentas autorizadas del proyecto. La invitación entregada como archivo utiliza el flujo normal de Google y se puede usar aun con Gmail pendiente.

Para volver a autorizar Gmail, desde `reinventarse-app` ejecutá:

```powershell
node --env-file=.env.f09-external.local --import tsx scripts/f09-gmail-authorize.ts ../configuracion-local/credentials-f09-gmail-client.local.json
```

Abrí el [consentimiento local](http://127.0.0.1:43230/oauth/start) y seleccioná la casilla remitente del proyecto. Después de completar el consentimiento, ejecutá `-Action Restart` para que la presentación tome la autorización renovada.

## Comprobación de entrega

Se reinició la aplicación y se verificó que la base y las fotos siguieran disponibles. Gestión y el Portal abrieron la pantalla de acceso de Google desde Edge. Queda completar el ingreso con las cuentas autorizadas y aceptar la invitación del Portal. La tienda mostró fotografías y el carrito reconoció las prendas y sus precios vigentes. Los saldos pendientes conciliaron con los importes habilitados y en espera. El saldo de Caja concilió con el fondo inicial, las entradas y las salidas vigentes.
