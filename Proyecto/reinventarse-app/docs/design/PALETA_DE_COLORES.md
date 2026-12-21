# Paleta de colores de Reinventarse

**Paleta clara inicial · 15/11/2026.** La base verde cálida y las superficies claras parten del CSS de Reinventarse. Los tonos funcionales siguen la separación por significado de Polaris, con valores propios y contraste calculado. La identidad de marca es provisional hasta recibir el logo oficial. [Diseño visual de Shopify](https://shopify.dev/docs/apps/design/visual-design) · [WCAG 2.2](https://www.w3.org/TR/WCAG22/)

La **única fuente de verdad** en el repositorio es [`apps/web/src/color-tokens.css`](../../apps/web/src/color-tokens.css). [`apps/web/src/styles.css`](../../apps/web/src/styles.css) la importa y consume sus variables. El metadato de color del navegador toma `--color-canvas` al iniciar. Los hexadecimales de este documento registran los valores vigentes del CSS.

## Marca e interacción

| Token                 | Hex       | Tipo y función                     | Uso y combinación                                                                                                                                                                          |
| --------------------- | --------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--color-brand`       | `#285D48` | Marca · verde principal            | Marca provisional del encabezado con `--color-on-brand` (7,64:1). También alimenta las acciones y la selección mediante los alias indicados abajo.                                         |
| `--color-brand-hover` | `#1D4937` | Marca · verde de interacción       | Fondo y borde de acción primaria al pasar el puntero. Usá el mismo texto sobre marca (10,19:1).                                                                                            |
| `--color-brand-text`  | `#244C3B` | Marca · verde oscuro de tinta      | Enlaces, navegación, acciones secundarias e iconos de acción en superficies claras. 8,65:1 sobre lienzo, 9,67:1 sobre blanco y 8,16:1 sobre selección.                                     |
| `--color-brand-soft`  | `#E5EEE8` | Marca · verde claro de interacción | Alimenta el fondo de selección y de interacción secundaria. Usá texto principal, secundario o de marca encima (11,18:1, 5,04:1 y 8,16:1). Evitá usarlo como única indicación de selección. |
| `--color-on-brand`    | `#FFFFFF` | Marca · texto de alto contraste    | Tinta del sello de marca y origen de la tinta de acción primaria. Se resuelve desde `--color-text-inverse` en la paleta inicial y puede ajustarse dentro del bloque de marca.              |

| Alias semántico                | Hex resuelto | Uso                                                                                                                         |
| ------------------------------ | ------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `--color-action-primary`       | `#285D48`    | Fondo y borde de la acción de mayor prioridad.                                                                              |
| `--color-action-primary-hover` | `#1D4937`    | Interacción de la misma acción.                                                                                             |
| `--color-action-primary-text`  | `#FFFFFF`    | Texto sobre los dos fondos primarios.                                                                                       |
| `--color-selection-accent`     | `#285D48`    | Control seleccionado y contorno de selección. 6,45:1 contra su fondo y 6,83:1 contra el lienzo.                             |
| `--color-selection-surface`    | `#E5EEE8`    | Fondo de fila, navegación activa o elección. Acompañá con semántica y otro indicador visible como borde, subrayado o marca. |
| `--color-link`                 | `#244C3B`    | Enlace sobre superficie clara. Los enlaces dentro de texto conservan subrayado y foco.                                      |

## Superficies, texto y contornos

| Token                     | Hex       | Tipo y función                            | Uso y combinación                                                                                                                                                                                   |
| ------------------------- | --------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--color-canvas`          | `#F5F2EB` | Superficie · lienzo cálido                | Fondo general y color temático del navegador. Texto normal 11,85:1, texto secundario 5,34:1.                                                                                                        |
| `--color-surface`         | `#FFFEFA` | Superficie · tarjeta cálida               | Tarjetas base, diálogos y botones de icono. Texto normal 13,13:1, texto secundario 5,91:1.                                                                                                          |
| `--color-surface-raised`  | `#FFFFFF` | Superficie · blanco                       | Campos, paneles, fichas y avisos flotantes. Texto normal 13,25:1, texto secundario 5,97:1.                                                                                                          |
| `--color-surface-subdued` | `#FBFCFA` | Superficie · variante suave               | Paneles de filtros, barra de selección y resúmenes. Texto normal 12,88:1, texto secundario 5,80:1.                                                                                                  |
| `--color-surface-hover`   | `#FBFDFB` | Superficie · interacción suave            | Fondo complementario al pasar el puntero por tarjetas interactivas. Texto normal 12,96:1, texto secundario 5,84:1. Acompañá con foco u otro indicador según la interacción.                         |
| `--color-surface-neutral` | `#F3F4F2` | Superficie · gris suave                   | Fondo de fotos, etiquetas neutras o inactivas y variante del control del visor. Texto normal 12,01:1, texto secundario 5,41:1.                                                                      |
| `--color-surface-inverse` | `#24332C` | Superficie · tinta invertida              | Fondo oscuro de tooltips, resuelto desde `--color-text`. Usá `--color-text-inverse` (13,25:1).                                                                                                      |
| `--color-text`            | `#24332C` | Texto · principal                         | Títulos, valores y contenido sobre las superficies claras. Usá la tinta inversa en superficies oscuras.                                                                                             |
| `--color-text-muted`      | `#58675F` | Texto · secundario                        | Descripciones, datos de apoyo y etiquetas neutras. En las superficies claras anteriores da 5,34:1 o más, y 5,04:1 sobre selección. Los errores y avisos importantes tienen tono y etiqueta propios. |
| `--color-text-inverse`    | `#FFFFFF` | Texto · claro                             | Texto en tooltip y acciones destructivas. Se resuelve desde `--color-surface-raised`. Sobre fondo destructivo da 8,51:1 y en hover 11,14:1.                                                         |
| `--color-border-subtle`   | `#D8DED8` | Superficie · divisor                      | Separadores y bordes decorativos de superficies. 1,37:1 sobre blanco. Evitá usarlo para identificar por sí solo un control o estado.                                                                |
| `--color-border-hover`    | `#A9B9AE` | Superficie · borde suave de interacción   | Refuerzo en tarjetas al pasar el puntero. 2,05:1 sobre blanco. Evitá tomarlo como borde de control requerido o foco.                                                                                |
| `--color-border-control`  | `#78867D` | Estado de interacción · límite de control | Borde de campos y disparadores pequeños. 3,81:1 sobre blanco, 3,41:1 sobre lienzo y 3,22:1 sobre selección.                                                                                         |
| `--color-focus`           | `#196C9B` | Estado de interacción · foco en claro     | Anillo de foco general sobre fondos claros. Entre 4,78:1 y 5,74:1 en los pares claros de la interfaz. Conservá separación y probá el fondo adyacente.                                               |
| `--color-focus-on-dark`   | `#F2CF66` | Estado de interacción · foco en oscuro    | Anillo del control del visor. 9,54:1 sobre el velo del visor compuesto sobre blanco. Reservalo para superficies oscuras previamente verificadas.                                                    |

## Estados funcionales

| Token                         | Hex       | Tipo y función                           | Uso y combinación                                                                                                                         |
| ----------------------------- | --------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `--color-success-text`        | `#24523D` | Estado · éxito                           | Texto de éxito y acento de aviso confirmado. 7,99:1 sobre el fondo de éxito y 8,94:1 sobre blanco.                                        |
| `--color-success-surface`     | `#EAF5ED` | Estado · éxito suave                     | Fondo de confirmación, servicio operativo y estado habilitado. Acompañá con texto de estado. Para selección usá su propio token.          |
| `--color-warning-accent`      | `#8A641D` | Estado · advertencia                     | Acento e iconografía de advertencia, apto también para texto sobre fondo de advertencia (5,15:1) o blanco (5,36:1).                       |
| `--color-warning-surface`     | `#FFFAF0` | Estado · advertencia suave               | Fondo de aviso, revisión de excepción de precio y aviso de auditoría. Usá el acento de advertencia o texto principal (12,74:1).           |
| `--color-warning-border`      | `#D7BD85` | Estado · borde decorativo de advertencia | Delimita paneles de revisión (1,75:1 sobre fondo de advertencia). El aviso necesita texto y el acento fuerte si el borde comunica estado. |
| `--color-error-text`          | `#9A352E` | Estado · error                           | Texto de error, borde inválido y acento de aviso. 6,04:1 sobre fondo de error, 7,19:1 sobre blanco y 6,43:1 sobre lienzo.                 |
| `--color-error-surface`       | `#F8E8E5` | Estado · error suave                     | Fondo de mensaje o estado de operación fallida, con texto de error o texto principal (11,15:1).                                           |
| `--color-info-accent`         | `#185C87` | Estado · información                     | Borde e iconografía de avisos informativos. Sobre blanco 7,19:1 y sobre lienzo 6,43:1. La etiqueta identifica el mensaje.                 |
| `--color-action-danger`       | `#8A2C26` | Estado · acción destructiva              | Fondo y borde de la acción de confirmación destructiva, con `--color-text-inverse` (8,51:1).                                              |
| `--color-action-danger-hover` | `#6D211C` | Estado · interacción destructiva         | Fondo y borde en hover, con `--color-text-inverse` (11,14:1).                                                                             |

Texto e iconos deben expresar qué pasó, qué estado tiene el registro o qué hará la acción. Una cuenta inactiva puede usar etiqueta neutra con texto. Reservá el rojo para errores y acciones con efecto destructivo. Usá color físico y color tarifario como datos etiquetados de la prenda, según corresponda.

## Decoración y profundidad

Los indicadores agrupados usan `--color-info-accent` con `--color-info-surface` (`#E7F1F6`) para el azul y `--color-indicator-violet` (`#715786`) con `--color-indicator-violet-surface` (`#F0EAF5`) para el violeta. Las etiquetas indican la modalidad o el estado junto a cada icono.

| Token                        | Hex         | Tipo y función                     | Uso y combinación                                                                                                                  |
| ---------------------------- | ----------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `--color-decorative-surface` | `#F6E9CF`   | Decorativo · ámbar suave           | Fondo del distintivo existente de etapa. Combinalo con la tinta decorativa. Evitá asignarle a este par significado de advertencia. |
| `--color-decorative-text`    | `#6E4D16`   | Decorativo · tinta ámbar           | Texto del distintivo de etapa sobre el fondo decorativo (6,39:1).                                                                  |
| `--color-shadow-card`        | `#24332C0D` | Decorativo · sombra leve           | Profundidad de tarjeta base.                                                                                                       |
| `--color-shadow-card-hover`  | `#24332C17` | Decorativo · sombra de interacción | Refuerzo de tarjeta al pasar el puntero.                                                                                           |
| `--color-shadow-floating`    | `#17261E2E` | Decorativo · sombra flotante       | Avisos y resultados desplegables sobre superficies claras.                                                                         |
| `--color-shadow-dialog`      | `#00000040` | Decorativo · sombra de diálogo     | Diálogos de confirmación y edición.                                                                                                |
| `--color-shadow-viewer`      | `#00000059` | Decorativo · sombra del visor      | Control de cierre superpuesto.                                                                                                     |
| `--color-overlay-dialog`     | `#0F1A1494` | Superficie · velo de diálogo       | Oscurece la vista de fondo. Presentá el texto de diálogo sobre su superficie opaca.                                                |
| `--color-overlay-viewer`     | `#0F1A14EB` | Superficie · velo del visor        | Fondo de fotos a pantalla completa. Botón claro y foco para entorno oscuro.                                                        |

Los hexadecimales de ocho dígitos tienen alfa. Su resultado depende del fondo. Usá sombras para profundidad y comprobá el contraste compuesto de un control sobre una capa translúcida. Las sombras y velos por sí solos carecen de un par de texto aprobado.

## Combinaciones y contraste

- Los valores indicados se calcularon en sRGB con luminancia relativa WCAG, a dos decimales. El cálculo aplica al par indicado. Verificá el resultado real si intervienen opacidad, imagen o capas.
- Exigí 4,5:1 para texto normal y 3:1 para texto grande según WCAG. Verificá 3:1 contra colores adyacentes para límites, foco y señales gráficas necesarias. Probá contraste y legibilidad de controles deshabilitados aunque WCAG exceptúe controles inactivos de esos mínimos.
- Elegí tokens por función en estilos CSS, SVG (`currentColor` cuando corresponda) y configuraciones visuales. Si una biblioteca futura exige una cadena CSS ya resuelta, obtenela desde la variable semántica. Reservá `inherit`, `currentColor` y transparencia para herencia, iconos y ausencia de pintura. Las fotografías y muestras de prendas son contenido.
- Evitá texto directo sobre fotografías de contraste variable, tintas suaves sobre blanco, divisores como única señal y estados basados solo en color. Para gráficos con series adicionales, definí sus tokens al diseñar el gráfico y acompañá los colores con etiquetas, símbolos o trazos. [WCAG 2.2](https://www.w3.org/TR/WCAG22/)

## Actualización con el logo oficial

1. Usá el original aprobado del logo. Leé sus rellenos o trazos del SVG. Para un raster, convertí el perfil a sRGB si corresponde y muestreá zonas opacas planas. Excluí transparencia, sombras y píxeles suavizados del borde. Identificá también versiones del logo para fondos claro y oscuro si existen.
2. Elegí con la persona responsable qué tono representa la marca y qué colores quedan reservados al gráfico o a usos decorativos. Prepará sus variantes de interacción, texto y fondo suave. Si el color exacto del logo ofrece contraste insuficiente en un control, ajustá la luminosidad de la variante de interfaz y conservá el recurso de marca aprobado.
3. Modificá el bloque «Marca y sus roles de interacción» de [`apps/web/src/color-tokens.css`](../../apps/web/src/color-tokens.css). Empezá por `--color-brand`, `--color-brand-hover`, `--color-brand-text` y `--color-brand-soft`. Ajustá `--color-on-brand` solo si hace falta. Los alias trasladan el cambio a acciones, selección y enlaces. El bloque funcional conserva sus valores al actualizar el logo.
4. Recalculá como mínimo texto sobre acción normal y hover, tinta de marca y enlaces sobre todas sus superficies, texto sobre selección, contorno de selección junto a lienzo/superficie y foco contra los fondos adyacentes. Revisá en navegador botones, navegación, listas seleccionadas y mensajes funcionales, con teclado y pantalla pequeña. Si un par falla, corregilo en los tokens.
5. Actualizá esta tabla con los nuevos valores, pares, ratios y fecha de validación. Si también se aprueba un cambio del lienzo, editá `--color-canvas` en el mismo archivo. El navegador toma su valor al recargar la aplicación.
