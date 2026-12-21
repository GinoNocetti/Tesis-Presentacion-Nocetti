# Reinventarse

Monorepo de la aplicación Reinventarse. F01 aporta la base técnica. F02 implementa identidad Google verificada por Firebase `reinventarse---demo`, sesiones opacas locales y control de personal. F03 completó la gestión administrativa de proveedoras, prendas, fotos privadas, tarifas y promociones. F04 agrega condiciones comerciales versionadas, fondo inicial y fundamentos transaccionales para saldos, ventas y caja. [Contratos, migración y verificación de F04](docs/ops/F04_ECONOMICS.md)

## Instrucciones para agentes

`AGENTS.md` y `ENGINEERING_GUIDELINES.md` se incluyen en la raíz del repositorio para que sean aplicables en un checkout independiente. En el workspace original de tesis son espejos literales de los originales `../AGENTS.md` y `../ENGINEERING_GUIDELINES.md`, que se conservan intactos y son las fuentes de sincronización. `npm run check:policy-mirrors` compara ambos pares byte por byte en ese workspace y falla si divergen. `.gitattributes` preserva sus finales de línea al clonar en Windows. En un checkout independiente los originales externos no están presentes; se aplican las copias versionadas. Cualquier cambio a estas instrucciones debe sincronizarse con los originales en el workspace antes del commit.

## Interfaz y diseño

La aplicación toma Shopify Polaris como referencia de interfaz. Consultá el [sistema de diseño](docs/design/DESIGN_SYSTEM.md) y la [paleta de colores](docs/design/PALETA_DE_COLORES.md) antes de diseñar o modificar pantallas.

## Fuentes de tesis fuera del repositorio

`PROJECT_CONTEXT.md`, `USER_STORIES.md`, `ARCHITECTURE.md`, `IMPLEMENTATION_PLAN.md` y los materiales académicos se mantienen fuera de este repositorio. Antes de una tarea que dependa de reglas comerciales, permisos o alcance funcional, hay que obtener del responsable las versiones vigentes; no inferirlas ni incorporar documentos académicos al repositorio.

Antes de solicitar datos de configuración reutilizables, consultar `../configuracion-local/REFERENCIAS_DEMO.local.md` si está disponible y corresponde al entorno de trabajo. El archivo privado solo contiene referencias locales; nunca copiar sus valores a fuentes versionadas, artefactos, logs o evidencias.

## Requisitos y configuración local

Para la revisión con los mismos datos comerciales que la demostración desplegada, seguir primero la [guía del paquete de base y fotografías](../../Base%20de%20datos/LEEME.md) y luego [INSTALACION.md](INSTALACION.md). El paquete incluye restauración y verificación; las credenciales de Firebase y del almacenamiento se configuran para cada instancia.

- Node.js 24.22.2, npm 11.19.1 y Docker Engine. Para el entorno F03 separado, seguir [`../f03/UAT_GUIDE.md`](../f03/UAT_GUIDE.md); no ejecutar los comandos genéricos de DB mientras `.env` apunte al entorno anterior.
- Copiar `.env.example` a `.env`. Completar `FIREBASE_WEB_API_KEY` desde la app web `reinventarse-demo-web` del proyecto `reinventarse---demo`; esta clave es configuración pública de Firebase, no una credencial de servidor. No guardar claves privadas en ese archivo ni en el repositorio.
- En local, `APP_ORIGIN` debe coincidir exactamente con el origen del navegador. Firebase Admin usa Application Default Credentials cuando se prueban llamadas reales al proveedor; nunca usar el proyecto Firebase anterior.
- `.env` está excluido de Git y Docker. La configuración de Firebase Admin, la URL/credencial de Postgres y el secreto CSRF del entorno de demo se inyectan por separado en el servicio.

## Desarrollo y pruebas

```powershell
npm ci
Copy-Item .env.example .env
npm run db:up
docker compose exec -T db createdb -U reinventarse -O reinventarse reinventarse_f02_test
npm run db:migrate
npm run check
npm run test:integration
```

`npm run db:migrate` aplica migraciones únicamente a `DATABASE_URL`. El inicio de la API y la migración son pasos separados. La integración usa `TEST_DATABASE_URL` y admite las bases de prueba locales F01–F04. La puerta económica F04 requiere la base aislada `reinventarse_f04_test`. La guía indica cómo verificar F04 preservando la UAT F03. [Pruebas aisladas](docs/ops/F04_ECONOMICS.md#migración-y-pruebas)

Para iniciar la web y la API, ejecutar `npm run dev`. Vite está configurado para enviar `/api` al backend local. Para revisar accesos iniciales y recuperación administrativa, seguir [el runbook de autenticación F02](docs/ops/F02_AUTHENTICATION.md). Para el comando de recuperación técnica del outbox, leer [el runbook F02](docs/ops/F02_DEMO_RUNBOOK.md); no envía mensajes externos.

F10 incorpora la tienda pública en `/tienda` y el módulo de publicación en `/gestion/catalogo`. El ensayo local reutiliza una sola base de inventario con datos sintéticos. [Contrato y publicación F10](docs/ops/F10_PUBLIC_CATALOG.md) · [Guía de validación local](../f10/UAT_GUIDE.md)

F11 incorpora `/tienda/carrito` y `/gestion/pedidos`, con concreción total o parcial desde Ventas. La demo F11 usa una base y un buzón sintéticos dedicados. [Contrato y operación F11](docs/ops/F11_ORDERS.md) · [Guía de validación F11](../f11/UAT_GUIDE.md)

## Imagen local

`docker compose build app` construye la imagen endurecida. El servicio Compose está destinado al smoke local y no es la configuración de Render. Un contenedor de pruebas requiere configuración sintética compatible con `NODE_ENV=test`; el servicio de demo exige HTTPS, `DATABASE_SSL_MODE=require`, un secreto CSRF no local y credenciales limitadas de Firebase Admin. No publicar la imagen ni ejecutar migraciones desde el arranque.

## Seguridad administrativa

- Firebase `reinventarse---demo` es el único proyecto objetivo. `firebase-admin` verifica el token con comprobación de revocación; la aplicación comprueba vínculo local y permisos. Una identidad Google válida no obtiene acceso automáticamente.
- El navegador intercambia el ID token por una sesión de aplicación aleatoria. La base guarda solo su hash; la cookie es HttpOnly, SameSite=Lax y, con HTTPS, usa el prefijo `__Host-`. El SDK de Firebase usa persistencia en memoria. No se guardan tokens ni cachés privadas en Web Storage.
- Solo una Socia administra personal. El bootstrap inicial y la recuperación de una Socia previamente vinculada son comandos locales protegidos, fuera de HTTP y auditados. No hay endpoint público para elevar permisos.
- La autorización se comprueba en el servidor. F02 no incluye operaciones comerciales ni permite facultades financieras efectivas.
- F03 verifica cada facultad en servidor y exige origen/CSRF para las escrituras. Los códigos de prenda vienen de una secuencia no cíclica; las salidas quedan en historial y no se eliminan.
- El adaptador `PrivateMediaStore` actual para GCS corresponde a la base productiva descrita en la arquitectura; no satisface por sí solo DP-01 para la demo gratuita. DP-01 contempla un bucket privado Supabase Storage con credenciales solo de servidor y URLs firmadas. Esa integración y su bucket aún no se configuraron. Para UAT local se habilita solo `F03_MEDIA_STORAGE_MODE=development-memory`: las fotos desaparecen al detener la API y este modo no valida durabilidad ni URLs firmadas externas. No usar un bucket público.
- `npm run f03:media:recover` limpia objetos huérfanos/anteriores con la cola idempotente. El comando actual requiere acceso limitado a Cloud Storage; no ejecutarlo en UAT local ni cambiar recursos sin autorización.
- `SEC-F00-01` continúa como riesgo residual aceptado solo para pruebas sintéticas en el proyecto Firebase anterior. No se reutiliza el proyecto afectado ni se habilitan usuarios reales, contraseñas reales o producción.

### Google Analytics del catálogo desplegado

- Activar el envío de visitas y vistas de prendas con `F10_GA_NAVIGATION_ENABLED=true`, `F08_GA_MEASUREMENT_ID` y `F08_GA_MP_SECRET`. El secreto se guarda solo en la API. La navegación pública mantiene el identificador de sesión en memoria y respeta Do Not Track.
- `F10_GA_TEST_NAVIGATION=true` conserva su restricción a perfiles locales sin producción. No combinar ambos modos. La activación del catálogo no inicia el envío de ventas históricas.
- Para mostrar el informe de Gestión, configurar `F08_GA_PROPERTY_ID`, `F08_GA_CREDENTIALS_FILE` y `F08_GA_CATALOG_AVAILABLE_FROM` (fecha inicial de medición en formato `AAAA-MM-DD`). En Render, `GA_CREDENTIALS_BASE64` permite que el arranque prepare automáticamente el archivo de credenciales y `F08_GA_CREDENTIALS_FILE`.
- La cuenta de servicio necesita acceso Lector a la propiedad y la Google Analytics Data API habilitada en su proyecto. El informe requiere la dimensión personalizada de evento `rv_item_id`.
- Google Analytics puede demorar en procesar los eventos. El informe distingue configuración pendiente, datos incompletos y períodos consolidados; no reconstruye visitas a partir del inventario o de las ventas de demostración.

## Estado y límites

Los informes y evidencias de fase se conservan en el workspace de tesis. F09 quedó cerrada el 02/12/2026 en desarrollo, validación funcional y aceptación visual. El personal habilitado inicia la invitación desde la ficha de la proveedora.

DP-03 conserva el control de continuidad del remitente a partir del 09/12/2026 a las 01:35, hora argentina. El [verificador de DP-03](scripts/dp03-gmail-check.ts) permite renovar el acceso con la misma credencial definitiva y enviar un correo de control con el receptor suspendido. Las credenciales y el perfil se mantienen fuera del repositorio. F10 queda disponible para un nuevo encargo.
