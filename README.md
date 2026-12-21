# Reinventarse

**Gino Nocetti Anria · Analista de Sistemas**

Reinventarse reúne la gestión de una feria de indumentaria en consignación, el portal de consulta de saldos para proveedoras y el catálogo público con pedidos.

| Carpeta                     | Contenido                                                                                                                                    |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `Proyecto/reinventarse-app` | Código fuente, recursos, migraciones, configuración de construcción y [guía técnica de ejecución](Proyecto/reinventarse-app/INSTALACION.md). |
| `Base de datos`             | [Paquete portable e instrucciones de restauración](Base%20de%20datos/LEEME.md), con los datos de demostración y las 46 fotos asociadas.      |
| `Documentación`             | Reservada para la documentación académica.                                                                                                   |
| `Presentación`              | Reservada para el material de defensa.                                                                                                       |
| `DNI`                       | Reservada para los archivos de identidad requeridos por el protocolo, con acceso restringido.                                                |

La entrega incorpora el sistema y el paquete de datos para revisión local. El material académico se completa en sus carpetas correspondientes.

## Accesos al sistema desplegado

- [Gestión](https://reinventarse-tesis.pages.dev/gestion)
- [Portal de proveedoras](https://reinventarse-tesis.pages.dev/portal)
- [Tienda](https://reinventarse-tesis.pages.dev/tienda)

Frontend en Cloudflare Pages; API y PostgreSQL 17 en Render Free. La base gratuita vence el 20/01/2027 y debe respaldarse antes. La demostración está cargada, las fotografías usan Google Cloud Storage y la analítica del catálogo está configurada. El paquete local conserva los datos comerciales de esa demostración, con las sesiones de acceso excluidas. Consultá la [configuración y verificación del despliegue](Proyecto/reinventarse-app/INSTALACION.md#despliegue-de-la-tesis-render-y-cloudflare-pages).
