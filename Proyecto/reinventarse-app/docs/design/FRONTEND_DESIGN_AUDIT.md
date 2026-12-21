# Auditoría del sistema de diseño del frontend

**Revisión:** U50 · 16/11/2026  
**Estado:** implementación aplicada; validación manual responsive y de accesibilidad pendiente.

## Alcance relevado

La inspección de rutas y componentes encontró interfaces implementadas en `apps/web` para acceso, administración de personal y los cinco módulos inicializados de F03. No se encontraron pantallas de portal de proveedoras, catálogo público, pedidos, ventas, saldos, Caja ni Reportes. Esas superficies siguen fuera del código actual y no se agregaron como parte de esta tarea.

| Ruta/superficie                    | Pantalla y estados presentes en el código                                                                                                                                                              | Estado U50                                                                                                    |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `/`                                | Acceso Google; comprobación de sesión, carga, error, envío pendiente, identidad autenticada y entrada a los módulos autorizados.                                                                       | Actualizada con el encabezado compartido y panel de acceso; UAT manual pendiente.                             |
| `/personal`                        | Gestión exclusiva de Socia; sesión requerida y acceso denegado, carga/error/vacío, vinculación, edición, operación pendiente, éxito y validación.                                                      | Actualizada con ancho de lectura acotado, agrupación de formularios y estados legibles; UAT manual pendiente. |
| `/gestion`                         | Índice de módulos filtrado por capacidades de la sesión.                                                                                                                                               | Actualizada con título jerárquico y tarjetas navegables; UAT manual pendiente.                                |
| `/gestion/proveedoras`             | Búsqueda y filtros, alta, selección, acciones autorizadas, ficha, historial, contacto individual, archivo y eliminación restringida; carga, vacío, error, validación, confirmación, conflicto y éxito. | Actualizada con navegación estable entre módulos y estilos compartidos; UAT manual pendiente.                 |
| `/gestion/recepcion`               | Búsqueda de titular, formulario por unidad, borrador/carrito de lote, fotos opcionales, confirmación, estados inciertos/fallo parcial y recepciones recientes.                                         | Actualizada con navegación estable y ajustes de densidad/controles; UAT manual pendiente.                     |
| `/gestion/inventario`              | Búsqueda, filtros, paginación, detalle/historial, edición, fotos/visor y salidas autorizadas; carga, vacío, error, validación, confirmación y resultado.                                               | Actualizada con navegación estable y jerarquía compartida; UAT manual pendiente.                              |
| `/gestion/tarifario`               | Consulta/edición de tarifas y cotización de precio; carga, error, vacío, validación, guardado pendiente y resultado.                                                                                   | Actualizada con navegación estable y estilos de formulario/estado; UAT manual pendiente.                      |
| `/gestion/promociones`             | Listado, creación, edición, alcance y vigencia; carga, error, vacío, validación, guardado pendiente y resultado.                                                                                       | Actualizada con navegación estable, tarjetas y estados tipográficos; UAT manual pendiente.                    |
| `/gestion/precios`                 | Compatibilidad de URL: redirección a `/gestion/tarifario`.                                                                                                                                             | Conservada; no se alteró el destino.                                                                          |
| Rutas restantes y error inesperado | Página 404 y límite de errores de React.                                                                                                                                                               | Conservados dentro del marco visual global; no se modificó su comportamiento.                                 |

## Cambios aplicados

- `apps/web/src/app/App.tsx` y `apps/web/src/app/ErrorBoundary.tsx`: el encabezado quedó separado del `main`; se agregó “Saltar al contenido”, navegación principal con `aria-current` en la ruta exacta, paneles de ancho acotado para acceso/404/error y el estilo compartido de acción para volver a cargar.
- `apps/web/src/features/f03/F03Page.tsx`: se organizaron los encabezados de página, se acotaron los estados de acceso/denegación y se agregó una navegación secundaria entre rutas existentes. Los enlaces se filtran con las mismas capacidades de sesión que ya gobiernan cada módulo; no otorgan permisos ni cambian la autorización del servidor. Tarifario y Promociones ahora presentan carga, error con reintento de lectura y vacío; los botones de alta comunican su estado pendiente.
- `apps/web/src/styles.css`: se afinó la escala tipográfica, espaciado, superficies, formularios, botones, tarjetas y mensajes; los objetivos interactivos pequeños principales alcanzan aproximadamente 44 px CSS. Se mantienen el reflujo móvil, foco visible, estados semánticos y reducción de movimiento.
- No se agregaron dependencias, endpoints, campos, operaciones ni módulos. No hubo cambios en API, datos, reglas comerciales o contratos.

## Paleta y componentes compartidos

`apps/web/src/color-tokens.css` sigue siendo la única fuente de color. `apps/web/src/styles.css` importa el archivo al inicio y consume tokens semánticos para marca, selección, superficies, texto, foco y estados funcionales. `apps/web/src/main.tsx` obtiene de `--color-canvas` el color del navegador. La revisión no encontró colores directos dispersos en los estilos de pantalla y no necesitó agregar tokens; por eso `PALETA_DE_COLORES.md` no cambió.

Se reutilizan los componentes ya existentes en `apps/web/src/shared/ui/`: `FormField`, `FeedbackProvider`, `ConfirmDialog`, `EditDialog`, `SelectionActionBar`, `InfoTooltip`, `AdministrativeIconView` e `ImageViewer`. La API y el comportamiento de esas piezas no cambiaron.

`AGENTS.md` ya indicaba consultar `DESIGN_SYSTEM.md` y `PALETA_DE_COLORES.md`, reutilizar tokens/componentes y mantener esta auditoría. Se verificó que los archivos de la raíz de Tesis y del repositorio coinciden; no fue necesario modificar `AGENTS.md`.

## Validación y pendientes

- Con Node 24.22.2 y npm 11.19.1: `npm run typecheck --workspace=@reinventarse/web` pasó.
- Con el mismo toolchain: `npm run build:web` pasó; Vite compiló 296 módulos.
- No se ejecutaron suites de pruebas ni se modificaron datos UAT.
- No se obtuvo una inspección visual de navegador: la automatización disponible se detuvo porque no pudo determinar con confianza la URL de la ventana de Chrome. No se presentan capturas ni se afirma que se haya comprobado manualmente el resultado renderizado.
- Antes de aceptar el rediseño, revisar rutas y estados con la cuenta sintética en anchos 320/360, 768 y 1280 px, zoom 200/400 %, teclado, foco, lector de pantalla, textos largos y diálogos. Confirmar que las etiquetas activas y acciones visibles coinciden con las facultades reales.
- F03 permanece **En validación**. La UAT manual de U48/T07 sigue pendiente; U50 agrega esta revisión visual a esa puerta. DP-01 (Storage privado Supabase y persistencia/restore fotográfico) continúa diferida y sin satisfacer; el rediseño no cambia su estado. F04 no se inició.
