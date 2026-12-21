# Componentes administrativos compartidos

Estas piezas reúnen interacciones visuales que aparecen en los módulos administrativos. Los módulos conservan la propiedad de sus reglas de negocio, datos, permisos y llamadas al servidor.

## Navegación de Gestión

- `ManagementSidebar` vive en `PageFrame` y acompaña las rutas `/gestion/*` y Personal. Sus destinos siguen siendo enlaces del router; `aria-current="page"` identifica la ruta activa y la R abre Inicio de Gestión.
- La lista visible refleja las mismas capacidades ya usadas por F03. Es una decisión de presentación: el servidor conserva la autoridad para permitir cada operación.
- El modo recogido conserva el nombre accesible de cada destino y muestra una ayuda al pasar el puntero o recibir foco. En pantallas estrechas, los enlaces se distribuyen en filas sin cubrir el contenido.

## Selección y acciones

- `SelectionActionBar` mantiene el contador, el estado vacío y la limpieza de la selección.
- `IconActionButton` y `AdministrativeIconView` presentan acciones compactas con nombre accesible y ayuda contextual. El contenedor dueño del módulo decide cuándo habilitarlas.
- La selección conserva IDs estables internamente. Las tarjetas del directorio de Proveedoras muestran los contactos completos según el diseño solicitado; los selectores de otros módulos mantienen sus referencias enmascaradas. Nunca se muestra el UUID técnico ni se usa el nombre como clave.
- No inferir acciones en lote a partir del componente: fuera de Proveedoras, una selección habilita solo las operaciones individuales expresamente previstas por el módulo.

## Edición y confirmaciones

- `EditDialog` separa visualmente la edición del formulario de alta. El módulo provee campos, estado local, validación, persistencia y control de concurrencia; el diálogo resuelve foco, cierre, animación y prevención de descarte accidental.
- El diálogo recibe una solicitud de cierre protegida por el estado `dirty`; los formularios conservan su borrador si el guardado falla y confirman éxito antes de cerrar.
- `ConfirmDialog` se usa para acciones que requieren confirmación. Debe distinguir operaciones destructivas de cambios reversibles y dejar la ejecución final en el caso de uso del módulo.

## Ayuda, campos y feedback

- `InfoTooltip` está reservado para información complementaria no crítica. Se activa con hover, foco y toque. Errores, advertencias destructivas, motivos de rechazo y estados inciertos permanecen visibles en la pantalla.
- `FormField` asocia etiqueta, control y error de validación.
- `FeedbackProvider` agrupa notificaciones, anuncios accesibles, cierre manual y salida animada. Emitir éxito únicamente después de confirmar la respuesta del servidor; mantener los errores importantes legibles.

## Accesibilidad y movimiento

Mantener nombres accesibles en íconos, navegación por teclado, foco inicial/contención/retorno de diálogos y estados distinguibles sin depender solo del color. Las animaciones deben respetar `prefers-reduced-motion` y nunca retrasar ni cambiar el resultado de una operación.

No incorporar lógica comercial, autorización ni persistencia en estas piezas compartidas. Las rutas del servidor siguen siendo la autoridad para acceso, validación, idempotencia e integridad.
