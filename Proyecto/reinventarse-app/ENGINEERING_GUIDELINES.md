# Engineering Guidelines

> Guía reutilizable de ingeniería para proyectos nuevos. Está escrita para que una persona o un agente de IA pueda usarla como criterio de diseño, implementación y revisión.
>
> Versión: 1.0 · Revisada: 2026-08-21 · Base: aprendizajes del sistema de gestión de referencia, contrastados con prácticas vigentes.

## Cómo usar este documento

Estas reglas definen el **default** para un producto web de negocio con frontend y API. No sustituyen el juicio técnico: una excepción es válida si documenta el contexto, el beneficio esperado, el coste y cómo se comprobará que fue una buena decisión.

Las palabras normativas significan lo siguiente:

| Nivel | Significado |
| --- | --- |
| **MUST** | Obligatorio salvo excepción aprobada y documentada. |
| **SHOULD** | Regla que se sigue normalmente; apartarse exige una razón concreta. |
| **MAY** | Opción válida cuando el contexto la justifica. |
| **AVOID** | No usar salvo caso excepcional y explícitamente revisado. |

Las secciones 1–26 son la guía reutilizable. El apéndice resume qué se preserva y qué se corrige del proyecto que sirvió de referencia; no convierte sus decisiones accidentales en reglas.

---

## 1. Filosofía y principios centrales

1. **Simplicidad antes que ceremonial.** Empezar con el menor número de conceptos que permita resolver el problema con seguridad y claridad. Una capa, servicio o librería debe resolver una necesidad observable, no demostrar sofisticación.
2. **Organización por capacidad de negocio.** El primer lugar para buscar código debe ser el dominio funcional (`productos`, `ventas`, `cobros`, `organización`), no una carpeta global de “controllers” o “components”. Esta es una preferencia de organización del estilo de referencia y, además, una práctica sólida de mantenibilidad.
3. **Un flujo explícito por caso de uso.** Cualquier cambio relevante debe poder seguirse desde la pantalla o endpoint hasta la regla de negocio, la persistencia y los tests.
4. **Contratos antes de implementación.** Entradas, salidas, errores, permisos y efectos secundarios se definen antes de escribir la lógica.
5. **Seguridad por defecto.** El acceso es denegado salvo que exista una concesión explícita; los datos y secretos son privados salvo que se marque lo contrario.
6. **El servidor es la autoridad.** El frontend mejora la experiencia, pero nunca decide permisos, tenencia, precios, estados válidos ni integridad de datos.
7. **Las pruebas verifican comportamiento.** Una prueba que solo comprueba que una clase se instancia no protege el negocio.
8. **Operabilidad es parte de “terminado”.** Una funcionalidad no está lista sin configuración reproducible, observabilidad mínima, migración segura y forma de diagnosticar o revertir.
9. **Optimizar después de medir.** Añadir caché, colas, microservicios, CQRS o una segunda base de datos solo ante una necesidad medida o una restricción real.

### Perfil de decisiones por defecto

| Decisión | Default | Alternativa solo si… |
| --- | --- | --- |
| Arquitectura | Monolito modular | Hay independencia real de despliegue, escalado, propiedad o disponibilidad. |
| API | HTTP/JSON versionada y documentada | Hay un caso fuerte para eventos, gRPC o GraphQL; no por moda. |
| Persistencia | Base relacional + migraciones | El modelo o carga requiere otro almacenamiento y se explicita por qué. |
| Estado web | Estado local para UI; caché de servidor para datos remotos | Un store global resuelve coordinación real entre partes distantes. |
| Transacciones | En el límite del caso de uso | La operación es una sola escritura atómica o no comparte consistencia. |
| Asincronía | Solicitud síncrona corta | El trabajo es lento, reintentable, voluminoso o no debe bloquear la respuesta. |
| Abstracciones | Directas y locales | Hay más de un consumidor, una frontera externa o una variación esperada. |

## 2. Arquitectura

### 2.1 Default: monolito modular

**MUST** comenzar un sistema de negocio como un monolito modular, desplegable como una unidad, con módulos de dominio bien delimitados. Un módulo posee sus casos de uso, contratos HTTP, reglas y persistencia; otros módulos solo usan su API pública.

Esto preserva la mejor idea del proyecto de referencia: la navegación mental por dominios de negocio. También evita el coste operativo prematuro de microservicios: redes, consistencia distribuida, observabilidad, despliegues y contratos versionados entre servicios.

**MAY** extraer un servicio cuando se cumplan al menos dos de estas condiciones:

- Tiene equipo, ciclo de despliegue o requisito de disponibilidad propio.
- Necesita escalar de forma muy diferente durante un periodo sostenido.
- Posee datos y reglas con límites claros; no requiere transacciones frecuentes con el resto.
- El coste de coordinación dentro del monolito ya está medido y es mayor que el coste distribuido.

**AVOID** extraer servicios solo porque existen carpetas grandes, porque el framework lo facilita o porque se prevé un crecimiento hipotético.

### 2.2 Flujo de una solicitud

```text
Cliente web
  -> Router/página de feature
  -> hook de datos o acción de formulario
  -> cliente HTTP tipado
  -> Controller/handler HTTP
  -> validación de transporte + identidad/autorización
  -> caso de uso / servicio de aplicación
  -> reglas de dominio + repositorios + transacción
  -> base de datos / servicio externo
  -> DTO de respuesta + error normalizado
```

**MUST** mantener las flechas de dependencia hacia dentro: presentación depende de aplicación; aplicación depende de contratos/dominio; infraestructura implementa esos contratos. No es necesario crear una carpeta por cada anillo si el caso de uso es simple.

### 2.3 Reglas de dependencia

- **MUST:** un controller no accede al ORM ni implementa reglas de negocio.
- **MUST:** un componente React no construye URLs, headers de autenticación ni conoce detalles de Axios/fetch.
- **MUST:** una entidad ORM no se devuelve directamente al cliente.
- **MUST:** los módulos no importan archivos internos de otro módulo. Si requieren algo, ese módulo exporta un contrato o servicio explícito.
- **SHOULD:** cada módulo expone pocos puntos públicos y conserva el resto privado.
- **SHOULD:** eliminar ciclos en lugar de normalizarlos con `forwardRef`. Extraer un caso de uso, una política o un contrato más pequeño suele romper el ciclo.
- **AVOID:** una cadena fija `controller -> service -> repository -> persistence adapter` cuando cada capa solo reenvía argumentos sin agregar política, transformación, aislamiento de infraestructura o testabilidad.

## 3. Estructura de proyecto

### 3.1 Elegir topología de repositorio explícitamente

**MUST** elegir una de estas dos formas y documentarla en el README:

1. **Repositorios separados:** frontend y API tienen versión, acceso, despliegue y ciclo de vida propios.
2. **Monorepo con workspaces:** cuando comparten contratos, herramientas, release o equipo de forma habitual.

**AVOID** una carpeta contenedora ambigua con repositorios ocultos y una aplicación anidada a varios niveles. Complica los comandos, el estado de Git, los paths de CI y el onboarding.

Ejemplo de monorepo pequeño y claro:

```text
project/
  apps/
    web/
    api/
  packages/
    contracts/              # solo contratos neutrales o cliente OpenAPI generado
  infra/
    compose/
    deployment/
  docs/
    adr/
    runbooks/
  .env.example
  README.md
```

No se deben compartir entidades del ORM con el frontend. `packages/contracts` es opcional: un cliente generado desde OpenAPI suele ser una alternativa más limpia.

### 3.2 Backend por módulo de negocio

Para una API Nest/TypeScript, usar esta estructura como referencia, simplificando los directorios que no hagan falta:

```text
apps/api/src/
  app/
    app.module.ts
    main.ts
  config/
    env.schema.ts
    configuration.ts
  common/
    auth/
    errors/
    observability/
    pagination/
  modules/
    products/
      products.module.ts
      presentation/
        http/
          products.controller.ts
          dto/
      application/
        create-product.use-case.ts
        list-products.use-case.ts
      domain/
        product.ts
        product.repository.ts       # solo si es una frontera útil
        product.policy.ts
      infrastructure/
        persistence/
          typeorm-product.repository.ts
          product.orm-entity.ts
          product.mapper.ts
      products.spec.ts
```

Para CRUD sencillo, una versión menor es correcta:

```text
modules/brands/
  brands.module.ts
  brands.controller.ts
  brands.service.ts
  dto/
  entities/
  brands.repository.ts             # solo para queries no triviales
  brands.service.spec.ts
```

**MUST:** conservar juntos los archivos que cambian por la misma razón. **SHOULD:** mover a `common/` solo lo que tiene al menos dos consumidores reales y semántica estable. **AVOID:** un `common/` que termina siendo un segundo proyecto sin dueño.

### 3.3 Frontend por feature

```text
apps/web/src/
  app/
    router.tsx
    providers.tsx
    layout/
  features/
    products/
      api/
        products.api.ts
        products.queries.ts
      components/
        ProductForm.tsx
        ProductTable.tsx
      hooks/
      schemas/
        product.schema.ts
      types/
      pages/
        ProductsPage.tsx
    sales/
  shared/
    api/
      client.ts
      errors.ts
    components/
      ui/
    lib/
    hooks/
    types/
  assets/
  styles/
```

Esto conserva la intuitividad de colocar pantalla, formulario, servicio, validación e interfaces junto al dominio. Mejora el patrón antiguo separando las piezas comunes de las específicas y evitando que todo viva bajo un único `componentes/`.

**MUST:** un componente compartido no debe importar una feature concreta. **MUST:** un componente de feature no se convierte en “shared” hasta que dos features lo reutilizan sin forks ni props artificiales.

## 4. Separación de responsabilidades

| Capa | Hace | No hace |
| --- | --- | --- |
| Controller / route handler | Traduce HTTP a comando/query, obtiene actor, valida DTO, invoca caso de uso, define status/headers. | Queries ORM, reglas de precio, permisos ad hoc, serializar entidades crudas. |
| Guard / middleware | Autentica, autoriza, aplica rate limit, correlación. | Lógica de negocio o acceso de datos no relacionado a identidad. |
| Caso de uso / servicio de aplicación | Orquesta una intención de negocio, transacción, puertos y efectos. | Conocer `Request`, `Response`, JSX o detalles de transporte. |
| Dominio / política | Invariantes y cálculos puros o cercanos al modelo. | Llamar HTTP, leer variables de entorno, loguear secretos. |
| Repositorio | Encapsula consultas, persistencia e integración con el ORM. | Decidir permisos HTTP ni construir respuestas de UI. |
| Mapper / serializer | Convierte entre DTO, modelo de dominio, ORM y respuesta. | Agregar reglas de negocio ocultas. |
| Página / container web | Compone UI, routing y hooks de datos. | Contener reglas de negocio servidoras o detalles repetidos de transporte. |
| Componente de presentación | Renderiza y emite eventos tipados. | Ejecutar efectos remotos ocultos o leer globales sin contrato. |

### Cuándo crear una interfaz o repositorio

Crear una interfaz cuando al menos una de estas afirmaciones sea cierta:

- Existe una frontera externa: base de datos, email, almacenamiento, proveedor de pagos o API ajena.
- Hay dos implementaciones reales o una sustitución prevista a corto plazo.
- Una query compleja debe probarse y evolucionar sin exponer el ORM al caso de uso.
- La dependencia necesita un fake o mock pequeño para probar reglas de negocio.

No crearla si solo envuelve `repository.findOne(id)` y no añade semántica. En ese caso, inyectar el repositorio del ORM en el servicio o encapsular la query en el módulo, según el tamaño.

## 5. Backend

### 5.1 Controllers y casos de uso

**MUST:** cada endpoint recibe un DTO de entrada, un actor autenticado cuando aplique y delega una única intención. El nombre del caso de uso debe expresar la acción (`CreateInvoice`, `CloseCashBook`, `ImportPriceList`), no el detalle técnico.

```ts
// Correcto: HTTP fino y contexto de seguridad explícito.
@Post()
@RequirePermission('products:create')
async create(
  @CurrentActor() actor: Actor,
  @Body() input: CreateProductDto,
): Promise<ProductResponseDto> {
  return this.createProduct.execute({ actor, input });
}

// Incorrecto: mezcla transporte, ORM y reglas.
@Post()
async create(@Body() body: any) {
  const item = this.productRepository.create(body);
  if (body.price < 0) throw new BadRequestException();
  return this.productRepository.save(item);
}
```

**SHOULD:** separar comandos (mutan estado) y queries (leen) en métodos distintos; no es necesario implantar CQRS completo para hacerlo.

### 5.2 DTOs, entidades y serialización

- **MUST:** definir DTOs de entrada para `create`, `update`, filtros y acciones; activar validación global con `whitelist: true` y `forbidNonWhitelisted: true`.
- **MUST:** definir DTOs de salida o un serializer con allowlist. Campos como hash de contraseña, tokens, códigos de recuperación, secretos internos, auditoría sensible y relaciones no necesarias no salen nunca.
- **MUST:** validar y normalizar tipos de fechas, IDs, enums, decimales y paginación; no aceptar objetos sin forma definida.
- **SHOULD:** usar tipos distintos para `Create`, `Update`, `Response` y modelo de persistencia incluso si inicialmente coinciden.
- **AVOID:** retornar entidades TypeORM/JPA/ORM; una columna nueva puede filtrarse al cliente sin revisión.

### 5.3 Transacciones

**MUST:** delimitar una transacción en el caso de uso que necesita atomicidad y utilizar exclusivamente el `EntityManager`/repositorios entregados por esa transacción. TypeORM documenta este patrón con `DataSource.transaction(...)`; no se debe reutilizar el manager global dentro de ese callback ([TypeORM Transactions](https://typeorm.io/docs/advanced-topics/transactions/)).

```ts
async execute(command: CloseCashBookCommand): Promise<CloseCashBookResult> {
  return this.dataSource.transaction(async (manager) => {
    const cashBooks = manager.getRepository(CashBookEntity);
    const movements = manager.getRepository(CashMovementEntity);

    const book = await cashBooks.findOneByOrFail({ id: command.cashBookId });
    book.close(command.actor.id, command.closedAt);
    await cashBooks.save(book);
    await movements.save(command.movements.map(toMovementEntity));

    return toResult(book);
  });
}
```

**AVOID:** guardar un `QueryRunner`, `UnitOfWork` o `EntityManager` mutable en `this` de un provider singleton o inyectarlo y reasignarlo con un decorador. Las solicitudes concurrentes pueden compartir estado y cruzar transacciones.

**SHOULD:** usar una transacción para una transición de negocio completa, no una por helper. Si una importación tiene varias etapas, documentar cuáles son atómicas, cuáles se pueden reintentar y cómo se recupera un fallo parcial.

### 5.4 Persistencia y consultas

- **MUST:** usar parámetros enlazados para valores externos; nunca interpolar input en SQL, nombres de columnas, `ORDER BY` o fragmentos de query. Las opciones dinámicas se resuelven contra una allowlist.
- **MUST:** imponer en la base las invariantes que deben sobrevivir a concurrencia: `NOT NULL`, claves foráneas, únicos, checks, índices y restricciones de tenant cuando correspondan.
- **MUST:** paginar listas; limitar `pageSize`/`take` en servidor; ordenar de forma estable.
- **SHOULD:** revisar el plan de query e índices de cada endpoint de listado que crezca o se use en una pantalla frecuente.
- **SHOULD:** cargar únicamente columnas y relaciones necesarias; medir N+1 y payload antes de optimizar.
- **AVOID:** tablas de staging globales que se vacían antes de cada importación. Usar `batchId`/`tenantId`, estado de lote, idempotency key y limpieza programada.

### 5.5 Dinero, fecha y auditoría

- **MUST:** representar dinero con `DECIMAL/NUMERIC` o unidades enteras menores; nunca con `float` binario.
- **MUST:** centralizar la política de escala y redondeo por concepto (precio, impuesto, descuento, total). Aplicarla al calcular y persistir, y cubrir casos límite con pruebas; `toFixed()` de JavaScript no es la fuente de verdad contable.
- **MUST:** guardar timestamps en UTC y convertirlos solo en bordes de presentación; documentar el huso de reglas de negocio.
- **MUST:** derivar `actorId`, `tenantId`, empresa y punto de venta desde el contexto autenticado; no desde query/body para confiar en ellos.
- **SHOULD:** registrar auditoría de acciones de negocio sensibles con actor, recurso, antes/después minimizado, request/correlation ID y resultado.

## 6. Frontend

### 6.1 Componentes y páginas

**MUST:** separar página/container, componentes de feature y componentes de UI. Una página conoce routing y hooks; un formulario conoce campos y callbacks; un botón no conoce productos, ventas ni API.

**SHOULD:** revisar un componente que exceda aproximadamente 250–300 líneas, tenga más de una razón de cambio, mezcle fetching con cálculos y render pesado, o requiera muchos `useEffect`. El umbral no obliga a dividir un componente coherente; obliga a cuestionarlo.

**AVOID:** copiar una pantalla o contexto para “adaptarlo luego”. Extraer los datos variables y conservar una fuente de verdad.

### 6.2 Formularios y validación

- **MUST:** usar un formulario controlado por una biblioteca consistente, por ejemplo React Hook Form, para formularios no triviales.
- **MUST:** dar feedback de validación en cliente, pero repetir la validación autoritativa en servidor.
- **SHOULD:** co-localizar schema, tipo de formulario, componentes y mapeo request dentro de la feature.
- **MAY:** mantener Yup si el equipo ya lo domina y los schemas son locales. Usar Zod cuando su inferencia de tipos, parsing y reutilización controlada reduzcan duplicación real. No migrar solo por modernidad.
- **AVOID:** `any` en payloads, `catch` que devuelve `null` para todos los errores, o logging del payload de login/formulario.

### 6.3 Estado local, global y de servidor

| Tipo de estado | Default | Ejemplos |
| --- | --- | --- |
| Local de UI | `useState` | Modal abierto, fila seleccionada, texto temporal. |
| Local complejo | `useReducer` | Wizard, edición con transiciones coordinadas. |
| Compartido de UI estable | Context pequeño | Tema, idioma, layout, actor ya resuelto. |
| Datos del servidor | Hook de datos/caché | Listas, detalle, loading, error, invalidación. |

**SHOULD:** usar TanStack Query cuando varias pantallas necesitan fetching, caché, invalidación, cancelación, reintentos o mutaciones coordinadas; ofrece un ciclo de vida explícito para server state ([TanStack Query](https://tanstack.com/query/latest/docs/framework/react/overview)). Para una pantalla aislada con una sola request, una función async local clara puede ser más simple.

**AVOID:** usar Context como caché de API masiva o Redux/Zustand únicamente para reemplazar un `useState`. Tampoco persistir la caché sensible en almacenamiento web por defecto.

### 6.4 Cliente HTTP y contratos

**MUST:** centralizar el transporte en un cliente único y tipado. Debe resolver base URL, credenciales/cookies, timeout, headers comunes, cancelación y mapeo de error. Los servicios de feature solo definen recursos y tipos.

```ts
// shared/api/client.ts
export const http = axios.create({
  baseURL: import.meta.env.VITE_API_URL,
  withCredentials: true,
  timeout: 15_000,
});

// features/products/api/products.api.ts
export async function listProducts(filters: ProductFilters, signal?: AbortSignal) {
  const { data } = await http.get<Paginated<Product>>('/v1/products', {
    params: filters,
    signal,
  });
  return data;
}
```

**MUST:** validar respuestas críticas en el borde si provienen de servicios externos o contratos poco confiables. **SHOULD:** generar tipos/cliente desde OpenAPI cuando el número de endpoints o equipos lo justifique. **AVOID:** repetir manualmente URL, `localStorage.getItem`, headers y `try/catch` en decenas de servicios.

### 6.5 Routing, carga y accesibilidad

- **MUST:** declarar guardas de ruta para UX; el backend continúa siendo la única autoridad de permisos.
- **MUST:** manejar 401/403 de forma central y limpiar la sesión correctamente.
- **SHOULD:** cargar de forma diferida rutas administrativas o pesadas con `lazy`/`Suspense` cuando mejore el bundle inicial; no fragmentar componentes minúsculos sin medir.
- **SHOULD:** incluir loading, empty, error y retry states para cada pantalla de datos.
- **MUST:** usar elementos semánticos, etiquetas de formularios, foco visible, navegación por teclado, contraste y viewport escalable. No bloquear zoom del navegador sin una razón de accesibilidad excepcional.

## 7. Diseño de API

### 7.1 Convenciones

- **MUST:** publicar API bajo un prefijo y versión explícita, por ejemplo `/api/v1`.
- **MUST:** usar nombres consistentes de recursos y acciones. Elegir una lengua para el vocabulario de dominio y sostenerla; español es válido si es el lenguaje ubicuo del negocio.
- **MUST:** usar métodos HTTP con semántica coherente: `POST` crea/ejecuta comando, `GET` no muta, `PUT/PATCH` actualiza, `DELETE` elimina o desactiva con una política documentada.
- **SHOULD:** modelar acciones de negocio con subrecursos claros, por ejemplo `POST /cash-books/{id}/close`, en lugar de un `update` ambiguo.
- **MUST:** documentar endpoints, DTOs, seguridad, ejemplos y códigos de respuesta con OpenAPI; proteger o deshabilitar la UI Swagger en producción según necesidad.

### 7.2 Respuestas, errores y paginación

Éxitos simples pueden devolver el recurso directamente. Para listas, usar una forma consistente:

```json
{
  "data": [],
  "page": 1,
  "pageSize": 25,
  "total": 0
}
```

Errores deben tener contrato estable y no filtrar SQL, stack, secretos ni datos internos:

```json
{
  "error": {
    "code": "PRODUCT_CODE_ALREADY_EXISTS",
    "message": "El código de producto ya existe.",
    "details": [{ "field": "code", "reason": "unique" }],
    "requestId": "..."
  }
}
```

- **MUST:** mapear error de validación a 400/422, ausencia a 404, conflicto a 409, autenticación a 401, autorización a 403 y fallo inesperado a 500.
- **MUST:** imponer máximo de tamaño de página y de complejidad de filtros.
- **SHOULD:** usar cursor en vez de offset cuando el conjunto sea muy grande o reciba inserciones frecuentes.
- **SHOULD:** soportar `Idempotency-Key` en comandos que puedan duplicarse por reintentos de red y tengan efectos financieros o externos.

## 8. Base de datos y acceso a datos

### 8.1 Migraciones

- **MUST:** versionar migraciones revisables y ejecutar `synchronize: false` fuera de experimentos locales.
- **MUST:** probar migración desde una copia representativa y definir estrategia de rollback o migración hacia delante antes de deploy.
- **MUST:** separar fixtures sanitizados de backups. Un backup real no vive en `src/`, Git ni una imagen.
- **SHOULD:** hacer migraciones compatibles hacia atrás cuando frontend y backend puedan convivir en versiones distintas durante deploy.

### 8.2 Elección de ORM

No hay un ORM universalmente superior. La decisión debe explicitar el problema y el coste:

| Opción | Conviene cuando | Ventaja | Coste / cuándo no conviene |
| --- | --- | --- | --- |
| TypeORM | El equipo ya usa Nest, decoradores, relaciones y consultas expresivas; la migración desde el sistema de referencia aporta valor. | Integración madura con Nest y control directo de SQL/query builder. | Tipado de query menos estricto; exige disciplina en transacciones, mappers y carga de relaciones. No añadir capas espejo. |
| Prisma | Greenfield con CRUD relacional, schema-first y deseo de cliente generado con gran ergonomía de tipos. | Schema, migraciones y cliente tipado centralizados. | Introduce otro modelo mental y migración; no reemplazar TypeORM en un sistema estable solo por novedad. |
| Drizzle | El equipo prefiere SQL cercano, esquema TypeScript y poca magia de runtime. | Liviano y expresivo para queries SQL. | Más decisiones manuales en relaciones/patrones de repositorio; no es automáticamente mejor para dominio complejo. |

**MUST:** escoger uno por servicio y no mezclar ORMs sin una frontera clara. **SHOULD:** priorizar una base relacional para pedidos, stock, cuentas y valores por sus invariantes y transacciones. **MAY:** introducir lectura analítica separada cuando consultas/reportes medidos afecten al OLTP.

## 9. Validación y manejo de errores

La validación existe en tres niveles:

1. **Transporte:** DTO/schema rechaza forma, tipo, tamaño y valores básicos.
2. **Dominio:** caso de uso verifica permisos, transición de estado y reglas entre campos o recursos.
3. **Base de datos:** restricciones aseguran invariantes ante concurrencia o bypass.

**MUST:** capturar excepciones en un filtro/middleware global y convertirlas a un contrato seguro. **MUST:** preservar el status de excepciones conocidas; no convertir un 403 o 409 en 401/500 en un `catch` genérico. **MUST:** loguear la causa original solo del lado servidor, con contexto redactado.

**AVOID:** crear excepciones que llamen al constructor base más de una vez, envolver todo fallo como “error de conexión”, usar `throw new Error()` para casos de negocio, o devolver objetos de error heterogéneos según endpoint.

## 10. Seguridad

### 10.1 Identidad, permisos y tenencia

**MUST:** separar autenticación y autorización.

```text
Global Authentication Guard
  -> valida sesión/token y construye Actor
  -> deniega si no existe identidad

Authorization Guard / Policy
  -> evalúa permiso, rol, ownership y tenant
  -> deniega si no existe concesión

@Public()
  -> única excepción explícita, pequeña y revisada
```

- **MUST:** aplicar autenticación global por defecto. Un endpoint público lleva `@Public()` y se incluye en una allowlist revisada.
- **MUST:** modelar permisos/capacidades (`invoices:read`, `cash-books:close`) o roles configurables; no depender de un mapa fijo de IDs de rol en código.
- **MUST:** obtener actor, empresa/tenant y punto de venta del token/sesión validado. Si el usuario elige contexto, el servidor verifica primero que sea miembro y autorizado.
- **MUST:** comprobar autorización a nivel objeto: que el actor pueda leer/modificar *ese* recurso dentro de *ese* tenant, no solo que tenga una sesión válida.
- **MUST:** usar el actor autenticado para auditoría; nunca aceptar `usuarioId` del body/query como fuente de verdad.
- **MUST:** probar una matriz de acceso anónimo, usuario normal, rol elevado, tenant ajeno y recurso propio para cada familia de endpoints.

OWASP recomienda autorización consistente y **deny by default** para evitar acceso funcional no autorizado ([OWASP API5: Broken Function Level Authorization](https://owasp.org/API-Security/editions/2023/en/0xa5-broken-function-level-authorization/)).

### 10.2 Sesiones, JWT y OAuth

- **MUST:** no guardar access tokens, refresh tokens ni identificadores de sesión en `localStorage` o `sessionStorage`.
- **SHOULD:** para una SPA propia, preferir cookie `HttpOnly`, `Secure`, `SameSite` adecuado y protección CSRF; un BFF puede simplificar este modelo.
- **MUST:** hacer access tokens cortos; refresh tokens rotativos, revocables, con expiración, familia/sesión del lado servidor y detección de reutilización cuando el riesgo lo amerite.
- **MUST:** cerrar sesión invalidando sesión/refresh token y limpiar datos sensibles de cliente.
- **MUST:** validar issuer, audience, firma, expiración y algoritmo de tokens/OIDC; no decodificar un JWT en frontend para autorizar acciones sensibles.
- **MUST:** en OAuth/Google, aprovisionar usuarios solo mediante invitación, allowlist de dominio o una política explícita. Nunca otorgar acceso de negocio a cualquier cuenta externa válida por defecto.

OWASP advierte que el almacenamiento web es accesible para JavaScript de ese origen y recomienda no guardar tokens/sesiones allí; cookies `HttpOnly` reducen esa exposición ([OWASP Session Management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)).

### 10.3 Contraseñas y recuperación

- **MUST:** para proyectos nuevos usar Argon2id con parámetros revisados; bcrypt sigue siendo aceptable para legado si se usa un coste suficiente y una longitud compatible. Migrar hashes de forma gradual al próximo login, no mediante un big bang.
- **MUST:** responder el mismo mensaje a correos existentes/no existentes en recuperación y rate-limit por IP/cuenta.
- **MUST:** generar token de reset criptográficamente seguro, guardar solo su hash, expirar rápido, usar una sola vez e invalidarlo al cambiar contraseña.
- **MUST:** exigir token de reset válido o sesión actual + contraseña actual para cambiar una contraseña. La verificación de un código y el cambio deben estar vinculados en servidor, no en una secuencia confiada al navegador.
- **MUST:** no loguear contraseñas, hashes, códigos, tokens, `Authorization`, cookies, payloads OAuth ni entidades de usuario completas.

OWASP recomienda Argon2id como primera opción moderna y bcrypt como alternativa para sistemas heredados cuando no se dispone de Argon2/scrypt ([OWASP Password Storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)).

### 10.4 Superficie HTTP, archivos y secretos

- **MUST:** configurar allowlist de orígenes CORS por entorno; no usar CORS abierto en producción.
- **MUST:** aplicar headers de seguridad (por ejemplo Helmet) temprano en el bootstrap, HTTPS y límites de request. Nest documenta Helmet como middleware global de headers de seguridad ([Nest Helmet](https://docs.nestjs.com/security/helmet)).
- **MUST:** aplicar rate limit especialmente a login, reset, búsqueda costosa, exportación, OCR e importación. Definir límites por endpoint y almacenamiento compartido cuando haya varias instancias ([Nest Rate Limiting](https://docs.nestjs.com/security/rate-limiting)).
- **MUST:** proteger uploads; comprobar autorización, tamaño, MIME allowlist **y** firma/magic bytes. Guardar fuera del directorio ejecutable u object storage; renombrar archivos; no confiar en nombre/MIME declarado.
- **MUST:** ejecutar OCR, PDFs o importaciones grandes con timeout, límite de concurrencia y quota. Usar cola si la carga o la necesidad de reintento lo justifica.
- **MUST:** no versionar ni copiar secretos a imágenes. Versionar `.env.example` sin valores reales; usar secret manager/plataforma para producción. Docker indica que `ARG`/`ENV` no son apropiados para secretos de build y recomienda secret mounts ([Docker Build Secrets](https://docs.docker.com/build/building/secrets/)).
- **MUST:** si un secreto estuvo en Git o logs, revocarlo/rotarlo y revisar historial, artifacts y accesos; borrarlo del working tree no basta.

## 11. Testing

### 11.1 Pirámide pragmática

| Tipo | Qué protege | Ejemplos |
| --- | --- | --- |
| Unitario | Regla de negocio, cálculo, transición, mapeo. | Precio, saldo, permiso, normalizador. |
| Integración | Repositorio, migración, query, transacción, servicio externo adaptado. | Índice único, rollback, filtro tenant. |
| API/e2e | Contrato HTTP, validación, auth, autorización y flujo crítico. | Login, 403, crear factura, cerrar caja. |
| UI | Interacción, feedback, accesibilidad. | Formulario, error de API, tabla filtrada. |
| Journey | Camino de negocio de alto valor. | Login + operación crítica + resultado. |

- **MUST:** cada regla o corrección de bug tiene una prueba que habría fallado antes.
- **MUST:** unit tests de servicios mockean puertos/repositorios, no un contenedor Nest enorme sin necesidad.
- **MUST:** integración/e2e usa base efímera, migrada y aislada; nunca una base compartida de desarrollo/producción.
- **MUST:** probar autorización negativa (401/403/tenant ajeno), errores, rollback y validación, no solo camino feliz.
- **MUST:** separar comandos no mutables: `format:check`, `lint`, `typecheck`, `test`, `test:cov`, `test:e2e`, `build`.
- **MUST:** `lint` en CI no lleva `--fix`; `lint:fix` es una acción local explícita.
- **SHOULD:** correr cobertura en un job separado; usar umbrales progresivos y significativos. No activar instrumentación global por defecto si vuelve inestable o lenta la suite.

### 11.2 Herramientas

- **MAY:** usar Jest en backend Nest existente; no exige migración si la suite es sana.
- **SHOULD:** usar Vitest + Testing Library en frontend Vite nuevo: comparte configuración y experiencia del bundler ([Vitest Guide](https://vitest.dev/guide/)).
- **MAY:** usar Playwright para journeys críticos de navegador. Añade tiempo de CI y mantenimiento, por eso se reserva a flujos de valor, no a cada componente.

## 12. Rendimiento y escalabilidad

**MUST:** medir antes de optimizar. Establecer SLO/objetivo para rutas críticas: p95 de latencia, error rate, tamaño de respuesta, throughput y tiempo de job.

- **MUST:** paginar, imponer límites, validar tamaños y aplicar timeout a dependencias HTTP/DB.
- **SHOULD:** agregar índices a filtros y ordenamientos reales; revisar `EXPLAIN` y queries lentas.
- **SHOULD:** procesar importaciones/OCR/exportaciones largas fuera de la request cuando el volumen o p95 lo aconseje.
- **SHOULD:** cargar diferido pantallas pesadas y evitar renders innecesarios; perfilar antes de usar memoización masiva.
- **MAY:** cachear datos de lectura estable con TTL, invalidación y métricas de hit/miss. No cachear autorización ni datos financieros mutables sin diseño.
- **AVOID:** caché, Redis, colas, workers, CDN complejo o microservicios como respuesta automática a “puede crecer”.

## 13. Dependencias y librerías

### 13.1 Gobierno de dependencias

- **MUST:** declarar runtime de Node y package manager en `package.json`/tooling; usar una sola herramienta de lock por proyecto.
- **MUST:** instalar de forma reproducible: `npm ci`, `pnpm install --frozen-lockfile` o el equivalente de Yarn.
- **MUST:** ejecutar SCA/audit y secret scan en CI; bloquear vulnerabilidades critical/high salvo excepción con owner, mitigación y fecha de revisión.
- **MUST:** actualizar dependencias con cambios pequeños, build, test y revisión de breaking changes. No ejecutar arreglos forzados a ciegas.
- **SHOULD:** eliminar dependencias directas no usadas y evitar dos bibliotecas que resuelven la misma capa UI sin motivo.
- **SHOULD:** usar Dependabot/Renovate o proceso periódico equivalente.
- **AVOID:** rangos sin control como `"*"`, imágenes `latest` en producción o tipos de TypeScript dentro de `dependencies` de runtime.

La auditoría de paquetes es un control útil, pero no sustituye revisión de alcance, código ni tests ([npm audit](https://docs.npmjs.com/cli/audit/)).

### 13.2 Recomendaciones tecnológicas condicionadas

| Tecnología | Problema que resuelve | Cuándo conviene | Cuándo no / coste |
| --- | --- | --- | --- |
| NestJS | Módulos, DI, validación, guards y OpenAPI en APIs TypeScript. | Equipo TypeScript con dominios numerosos y necesidad de convenciones. | Añade decorators/DI y boilerplate; para API pequeña un framework minimal puede ser más claro. |
| React + Vite | SPA rápida y ecosistema amplio. | Backoffice, paneles y UX altamente interactiva. | Si SEO/SSR/streaming es requisito central, evaluar framework full-stack; no migrar una SPA estable por defecto. |
| TypeORM | Persistencia relacional en Nest existente. | Modelo relacional rico y equipo familiarizado. | Requiere disciplina; Prisma/Drizzle son alternativas, no upgrade obligatorio. |
| React Hook Form | Formularios extensos con buen rendimiento. | Formularios de negocio, arrays de items, validación. | Para formulario muy pequeño, un estado local puede ser más legible. |
| TanStack Query | Caché y ciclo de vida de datos remotos. | Múltiples listas/detalles/mutaciones comparten datos. | Añade conceptos; no hace falta en un formulario aislado. |
| Pino/JSON logger | Logs estructurados y económicos. | Producción con búsqueda/alertas; múltiples instancias. | Configuración de redacción y transporte adicional. |
| OpenTelemetry | Correlación de traces/métricas entre servicios. | Varias dependencias/servicios o diagnósticos de latencia complejos. | Instrumentación y backend de observabilidad; no es requisito para un CRUD local pequeño. |

## 14. Configuración y variables de entorno

```text
config/
  env.schema.ts           # forma y validación de variables
  configuration.ts        # objeto tipado único
.env.example              # nombres y ejemplos sin secretos
```

- **MUST:** validar configuración al iniciar y fallar rápido si falta una URL, secreto, puerto, origen CORS o configuración de DB requerida.
- **MUST:** leer `process.env` solo en el módulo de configuración. El resto recibe configuración tipada por inyección/argumento.
- **MUST:** usar `import.meta.env.VITE_*` solo para valores públicos del frontend. Todo valor `VITE_*` termina en el bundle: no es un lugar para secretos.
- **MUST:** mantener `.env`, `.env.*` con secretos y archivos de credenciales fuera de Git y del contexto de Docker; permitir únicamente `.env.example` saneado.
- **SHOULD:** documentar propósito, formato, entorno y owner de cada variable.
- **AVOID:** URL localhost, IP privada, client ID o feature flags literales distribuidos por el código.

## 15. Logging, observabilidad y operación

### 15.1 Logging

- **MUST:** usar logger centralizado, estructurado y con niveles. Cada evento relevante incluye timestamp, nivel, `requestId`, módulo, acción, actor/tenant pseudonimizado cuando corresponda y error seguro.
- **MUST:** aplicar redacción central a secretos, contraseñas, tokens, cookies, headers `Authorization`, códigos de reset, PII de alto riesgo y payloads completos.
- **MUST:** no usar `console.log` como logging de producción; no listar rutas internas, objetos de usuario o stack al cliente.
- **SHOULD:** registrar auditoría de negocio separada de logging técnico; la primera debe ser consultable y resistente a alteración casual.

### 15.2 Señales mínimas

- **MUST:** exponer health/liveness y readiness sin secretos; readiness verifica dependencias necesarias.
- **SHOULD:** medir request rate, latencia, 4xx/5xx, pool DB, jobs, tamaño de upload y colas si existen.
- **SHOULD:** crear alertas accionables: aumento de errores, fallos de migración, saturación, intento de acceso denegado anómalo o tarea atascada.
- **MAY:** instrumentar traces OpenTelemetry si hay varias fronteras remotas o incidentes difíciles de seguir ([OpenTelemetry for Node.js](https://opentelemetry.io/docs/languages/js/getting-started/nodejs/)).

## 16. Git y control de versiones

- **MUST:** cada repo tiene README, `.gitignore`, lockfile, runtime/package manager declarado y comandos reproducibles.
- **MUST:** no commitear secretos, dumps, coverage, `dist`, `node_modules`, archivos generados sin necesidad ni activos temporales.
- **SHOULD:** usar ramas cortas, commits pequeños con intención clara y PRs revisables. Una convención de commits es útil si habilita release/changelog, no por estética.
- **SHOULD:** proteger la rama principal con CI obligatorio, revisión y checks de seguridad.
- **SHOULD:** mantener ADRs para decisiones difíciles de revertir: ORM, autenticación, multi-tenancy, colas, modelo de despliegue.
- **AVOID:** mezclar refactor masivo, cambio de dependencia, migración y feature en una misma PR salvo que sea indivisible.

## 17. Calidad de código y naming

- **MUST:** activar TypeScript estricto tanto en frontend como backend (`strict: true`, incluyendo `noImplicitAny`); usar `unknown` en bordes y estrecharlo antes de usarlo.
- **MUST:** nombrar en una lengua consistente del dominio. Si el negocio usa español, `PedidoVenta` es mejor que una mezcla `SalesPedido`.
- **MUST:** usar `PascalCase` para clases/componentes/tipos, `camelCase` para variables/funciones y `kebab-case` consistente para archivos/directorios si el equipo lo adopta.
- **MUST:** corregir nombres erróneos al tocar un archivo (`context`, `persistence`, `interface`), sin mezclar una reescritura masiva no relacionada.
- **SHOULD:** preferir funciones pequeñas con una intención nombrable a comentarios que expliquen código enredado.
- **SHOULD:** usar formatter y lint en editor/pre-commit local; CI verifica, no reescribe.
- **AVOID:** `any`, booleanos de modo que multiplican ramas, nombres genéricos (`data`, `utils`, `manager`) sin contexto, y archivos que combinan API, UI, estado y reglas de negocio.

## 18. Documentación

Todo proyecto debe tener, como mínimo:

1. `README.md`: propósito, arquitectura resumida, requisitos, comandos, desarrollo local, variables, tests y despliegue.
2. `docs/architecture.md`: módulos, flujos críticos, límites y modelo de datos de alto nivel.
3. `docs/adr/`: decisiones de impacto duradero con contexto, opciones, decisión y consecuencias.
4. `docs/runbooks/`: migraciones, restore, rotación de secretos, rollback, incidentes y jobs.
5. `CONTRIBUTING.md`: workflow, quality gates y definición de terminado.
6. `SECURITY.md`: canal de reporte, secreto/rotación y política de vulnerabilidades.

**MUST:** actualizar documentación si cambia contrato, configuración, flujo de operación o decisión arquitectónica. **AVOID:** conservar el README generado por el template una vez que el producto tiene identidad propia.

## 19. Patrones de diseño que sí usar

| Patrón | Usar cuando | Regla |
| --- | --- | --- |
| Modular monolith | Casi siempre al inicio | Módulos por dominio, APIs explícitas. |
| DTO + mapper | Hay frontera HTTP/ORM o campos sensibles | Nunca exponer entidad cruda. |
| Repository/port | Query compleja o dependencia externa | No crear pass-throughs uno a uno. |
| Policy/strategy | Varias reglas de pago, precio o transición | Selección explícita y testeable; no `if` infinito. |
| Factory | Se crean variantes con invariantes | No factory para `new` trivial. |
| Transaction script/use case | Varias escrituras deben ser atómicas | Manager local al caso de uso. |
| Adapter | Servicio externo/ORM/storage | Aísla SDK y formato externo. |
| Result/error mapping | Errores esperados de frontera | Contrato HTTP uniforme. |
| Feature hooks + query keys | Server state compartido | Claves estables e invalidación deliberada. |

## 20. Anti-patrones

| Anti-patrón | Por qué falla | Alternativa |
| --- | --- | --- |
| “Cada entidad tiene cinco capas” | Añade navegación y mocks sin aislamiento real. | Empezar controller + service + ORM; extraer port cuando se justifique. |
| Guard que permite si falta metadata | Una omisión vuelve pública una ruta. | Auth global deny-by-default + `@Public()` explícito. |
| Token/refresh en localStorage | XSS puede exfiltrarlo. | Cookie HttpOnly/Secure/SameSite o BFF. |
| `usuarioId`/`empresaId` confiado desde cliente | Permite suplantar actor o tenant. | Contexto autenticado y verificación de membresía. |
| Entidad ORM como respuesta | Filtra campos nuevos/sensibles. | DTO de salida allowlist. |
| `catch { return null; }` | Borra causa, semántica y feedback. | Error tipado + boundary/mapeo central. |
| Context duplicado | Estados divergentes y mantenimiento triple. | Una fuente de verdad/hook compartido. |
| Seed HTTP público | Muta datos y expone bootstrap. | CLI/job administrativo protegido y no incluido en prod. |
| Backup/dump en `src` | Riesgo de datos, bloat y confusión de esquema. | Storage cifrado/restringido; migraciones + fixtures saneados. |
| Docker dev como producción | Ejecuta root, sin artefacto estable ni healthchecks. | Build multi-stage prod, no-root, assets explícitos y smoke test. |

## 21. Reglas para tomar decisiones

### 21.1 Antes de crear una abstracción

Responder por escrito:

1. ¿Qué variación, frontera o duplicación concreta elimina?
2. ¿Cuántos consumidores reales tiene hoy?
3. ¿La alternativa directa tiene un coste visible?
4. ¿Qué test será más simple gracias a ella?
5. ¿Cómo se eliminará si la hipótesis no se cumple?

Si no hay respuesta clara, **AVOID** crearla.

### 21.2 Antes de agregar una dependencia

1. ¿Qué problema no resuelve la plataforma o una dependencia ya presente?
2. ¿Tiene mantenimiento, licencia aceptable, soporte de runtime y seguridad vigente?
3. ¿Cuál es su tamaño, superficie de ataque y plan de actualización?
4. ¿Qué código propio elimina realmente?
5. ¿Cómo se probará su integración y cómo se sale de ella?

### 21.3 Antes de agregar infraestructura

Para caché, queue, worker, búsqueda, microservicio o nueva DB, documentar carga actual/esperada, SLO, fallo posible, coste operativo, ownership, alertas y rollback. Si la respuesta es “por si escala”, posponer.

### 21.4 Checklist de un nuevo módulo

- [ ] Nombre de dominio y propietario claro.
- [ ] Casos de uso y permisos definidos.
- [ ] DTOs entrada/salida y errores de contrato definidos.
- [ ] Migración, índices e invariantes de DB revisados.
- [ ] Actor/tenant derivado de contexto autenticado.
- [ ] Tests de éxito, validación, conflicto, auth y tenant ajeno.
- [ ] UI con loading/error/empty/success state.
- [ ] Logs/auditoría y métrica si afecta una operación crítica.
- [ ] Documentación/OpenAPI actualizada.

## 22. Workflow de desarrollo

1. **Entender:** describir problema, actor, datos, permisos, resultado y no-objetivos.
2. **Diseñar:** elegir módulo dueño, contrato, migración, amenazas y observabilidad mínima.
3. **Implementar verticalmente:** contrato -> caso de uso -> persistencia -> API -> UI; evitar capas huérfanas.
4. **Probar:** unitarios para reglas, integración para DB, API para permisos y journey si es crítico.
5. **Revisar:** usar la checklist de sección 23.
6. **Entregar:** CI verde, migración compatible, release/deploy reproducible, smoke test y rollback conocido.
7. **Observar:** medir uso, errores y latencia; refactorizar con evidencia posterior.

## 23. Checklist de code review

### Arquitectura y claridad

- [ ] ¿El cambio vive en el módulo dueño?
- [ ] ¿Cada archivo tiene una responsabilidad identificable?
- [ ] ¿Se agregó una abstracción solo con una razón concreta?
- [ ] ¿Hay dependencia circular, import interno de otra feature o duplicación evitable?

### Contrato y datos

- [ ] ¿Entrada y salida tienen tipos/DTOs explícitos?
- [ ] ¿La entidad ORM está aislada de la respuesta?
- [ ] ¿Paginación, orden y filtros tienen límites?
- [ ] ¿La migración contiene restricciones e índices necesarios?
- [ ] ¿La transacción cubre exactamente la invariancia requerida?

### Seguridad

- [ ] ¿La ruta es privada por defecto o lleva `@Public()` justificado?
- [ ] ¿Se valida permiso y ownership/tenant del recurso?
- [ ] ¿El actor viene del contexto autenticado, no del cliente?
- [ ] ¿No se agregaron secretos, logs sensibles, CORS abierto, upload ilimitado ni Swagger público accidental?
- [ ] ¿Se actualizó una dependencia vulnerable o se documentó excepción temporal?

### Frontend

- [ ] ¿El componente no mezcla transporte, UI y reglas de negocio?
- [ ] ¿El server state se invalida/actualiza correctamente?
- [ ] ¿Existen estados de loading, error, vacío y accesibilidad básica?
- [ ] ¿La configuración usa env público y no una URL literal?

### Calidad y operación

- [ ] ¿Lint, typecheck, tests y build pasan sin auto-fix?
- [ ] ¿Hay test de la regla/bug y de acceso denegado si aplica?
- [ ] ¿Logs, métricas y documentación cambian si corresponde?
- [ ] ¿La imagen/artifact incluye assets runtime y corre sin root?

## 24. CI/CD, despliegue y mantenimiento

### Pipeline mínimo

```text
checkout
  -> instalación desde lockfile
  -> format:check + lint + typecheck
  -> unit tests
  -> integration/API tests relevantes
  -> build
  -> dependency audit + secret scan + container scan
  -> artifact/image inmutable
  -> migración compatible y observable
  -> deploy del mismo artifact probado
  -> smoke test (health + flujo mínimo)
  -> monitorización / rollback si falla
```

- **MUST:** usar imágenes de runtime LTS activa o Maintenance LTS, revisar lifecycle periódicamente y pinnear base image por versión/digest en producción. Node recomienda usar solo Active o Maintenance LTS para producción ([Node Releases](https://nodejs.org/en/about/previous-releases)).
- **MUST:** construir frontend de producción como assets estáticos servidos por servidor/CDN adecuado; Vite dev server no es artefacto de producción.
- **MUST:** construir backend multi-stage, ejecutar como usuario no root, fijar `NODE_ENV=production`, incluir/montar assets runtime necesarios, healthcheck y graceful shutdown.
- **MUST:** no publicar DB, phpMyAdmin, BI/admin tools ni puertos internos al exterior por defecto. En desarrollo, usar perfiles y credenciales locales no reutilizadas.
- **MUST:** ejecutar migraciones como paso explícito, con backup probado, log y responsable; nunca como efecto implícito de `synchronize`.
- **SHOULD:** mantener rollback de aplicación y estrategia de datos compatible hacia adelante.

## 25. Checklist de finalización de proyecto

- [ ] Arquitectura, repositorio y comandos de desarrollo documentados.
- [ ] Módulos por dominio, ownership y contratos claros.
- [ ] Configuración tipada, `.env.example`, secretos externos y rotación definida.
- [ ] Auth global deny-by-default, autorización por objeto/tenant y rutas públicas revisadas.
- [ ] Contratos OpenAPI, DTOs respuesta y errores uniformes.
- [ ] Migraciones, restricciones, índices, backup/restore y rollback probados.
- [ ] Unit, integración, API/e2e y UI tests cubren riesgos reales.
- [ ] CI no mutable, audit/SCA, secret scan y build reproducible activos.
- [ ] Imagen de producción no-root, LTS, assets, healthcheck y smoke test.
- [ ] Logs redactados, health/readiness, métricas y alertas mínimas activas.
- [ ] Dependencias vulnerables aceptadas solo con excepción temporal documentada.
- [ ] README, ADRs y runbooks actualizados.

## 26. Ejemplos de decisiones correctas e incorrectas

### Abstracción útil

```ts
// Útil: aísla un proveedor externo y permite fake en tests.
export interface Mailer {
  sendPasswordReset(input: PasswordResetEmail): Promise<void>;
}

export class NodemailerAdapter implements Mailer {
  async sendPasswordReset(input: PasswordResetEmail): Promise<void> {
    // SDK, configuración y sanitización quedan aquí.
  }
}
```

### Abstracción prematura

```ts
// Evitar: tres capas que no agregan política, transformación ni frontera.
class ProductRepository {
  constructor(private readonly adapter: ProductAdapter) {}
  findById(id: number) { return this.adapter.findById(id); }
}

class ProductAdapter {
  constructor(private readonly orm: Repository<ProductEntity>) {}
  findById(id: number) { return this.orm.findOneBy({ id }); }
}
```

### Autorización correcta

```ts
@Get(':id')
@RequirePermission('invoices:read')
getOne(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
  return this.getInvoice.execute({ actor, id });
}

// En el caso de uso: además del permiso general, verifica que invoice.tenantId
// coincida con actor.tenantId o que exista una delegación explícita.
```

### Importación robusta

```text
POST /imports
  -> valida archivo y actor
  -> crea ImportBatch { id, tenantId, status: "pending", checksum }
  -> encola/procesa con batchId
  -> staging siempre filtra por batchId + tenantId
  -> cada transición es idempotente y observable
  -> publica resultado/errores por batch
```

No borrar una tabla de staging compartida ni confirmar cada helper por separado si el usuario espera una importación atómica.

---

# Apéndice A. Decisiones derivadas del proyecto de referencia

## A.1 Qué se conserva

| Hallazgo | Clasificación | Regla derivada |
| --- | --- | --- |
| Carpetas frontend y backend agrupadas por gestión de productos, ventas, cobros, organización, etc. | Preferencia de estilo + buena práctica | **SHOULD** organizar por capacidad de negocio y co-localizar artefactos de cada feature/módulo. |
| Separación controller/service/persistencia, DTOs, mappers e interfaces | Buena intención arquitectónica | **MUST** mantener responsabilidades separadas; **AVOID** reproducir capas que solo delegan. |
| TypeScript en ambos extremos, DTOs con class-validator y `ValidationPipe` estricta | Buena práctica general | **MUST** conservar type safety y validación de borde. |
| Migraciones y `synchronize: false` | Buena práctica general | **MUST** versionar esquema y prohibir sincronización automática en producción. |
| Formularios con React Hook Form/Yup, componentes UI y utilidades reutilizables | Buena práctica condicionada | **SHOULD** reutilizar formularios/UI cuando hay semántica estable; mantener la validación de servidor. |
| Swagger, Logger, soft-delete y auditoría | Decisiones útiles pero incompletas | **SHOULD** conservarlas, con salida DTO segura, permisos, redacción y políticas de retención. |
| Docker multi-stage y lockfile backend | Buena base operativa | **MUST** conservar la reproducibilidad y corregir usuario, runtime, assets y secrets. |

## A.2 Cambios que no se deben copiar

La siguiente tabla es un resumen crítico del sistema de referencia. Cada fila responde qué existe, por qué importa, cómo cambiarlo, beneficio y trade-off.

| Prioridad | Problema observado | Por qué es un problema | Mejora requerida | Beneficio | Trade-off |
| --- | --- | --- | --- | --- | --- |
| P0 | Secretos reales en `.env-temp` versionado y credenciales en compose/logs. | Exposición de DB, JWT, correo y potenciales accesos persistentes; el archivo incluso puede entrar al contexto de build. | Rotar/revocar secretos, revisar historial/logs, usar `.env.example` saneado y secret manager/runtime injection. | Reduce compromiso y hace deploy reproducible. | Gestión local/producción algo más operativa. |
| P0 | El guard de auth devuelve `true` cuando falta `@Roles`; 68 de 102 controllers no tienen guard local y hay rutas mutables públicas. | Una omisión de decorator expone funcionalidad administrativa y datos. | Auth global que valida identidad siempre, `@Public()` explícito, guard/policy de permisos separado y tests de autorización. | Seguridad auditable y deny-by-default. | Hay que declarar permisos de cada endpoint. |
| P0 | Seeds mutables públicos vía `GET`, incluyendo cuentas iniciales. | Un endpoint de bootstrap puede modificar/filtrar datos en producción. | Eliminar controllers de seed de producción; usar CLI/job administrativo protegido y fixtures sanitizados. | Elimina una superficie crítica. | Setup local requiere comando explícito. |
| P0 | Login firma `empresaId` enviado por cliente; actor/usuario se acepta en query/body en varias operaciones. | Riesgo de IDOR, suplantación de auditoría y cruce de tenant. | Resolver y verificar membresía en servidor; derivar actor/tenant de la sesión. | Integridad multi-tenant y trazabilidad real. | Modelar membresías y policies. |
| P0 | Login y controller devuelven entidad `Usuario` sin exclusión de hash/código de reset. | Puede exponer hash de contraseña y token/código de recuperación. | Response DTO/serializer allowlist y pruebas de campos prohibidos. | Evita filtración por cambios futuros de entidad. | Mappers adicionales, pequeños y explícitos. |
| P0 | Cambio de contraseña público/no ligado a reset; Google crea usuarios con rol por defecto; logs contienen payloads y secretos. | Permite toma de cuenta, escalada o fuga de información. | Flujo de reset de uso único/expirable/hasheado, rate limit, invitación/allowlist OAuth y redacción central. | Autenticación defendible. | Más persistencia de sesión/reset y UX algo más guiada. |
| P0 | Decorador transaccional reasigna `this.uow` en adapters singleton; `DatabaseConnectionException` invoca `super` dos veces. | Concurrencia puede mezclar transacciones; el constructor lanza `ReferenceError` al ejecutarse. | Transacción con manager local por caso de uso y filtro de errores probado. | Atomicidad y manejo de error confiables. | Pasar manager/puertos de manera explícita en operaciones compuestas. |
| P1 | Importaciones usan staging global (`DELETE FROM temp_*`) y varias transacciones por fase. | Cargas concurrentes pueden borrarse/mezclarse y dejar resultados parciales. | Lote por tenant, idempotencia, estado, transacción/límites definidos y job asíncrono si hace falta. | Importación segura y recuperable. | Modelo de lote y monitoreo adicional. |
| P1 | Front guarda refresh token en `localStorage`, no tiene guardas de ruta ni cliente HTTP único; URL API literal. | XSS puede robar sesión; UX inconsistente; despliegue depende de editar código. | Cookie HttpOnly o BFF, route guards de UX, cliente central y `VITE_API_URL`. | Menos duplicación y menor riesgo. | CSRF/BFF/configuración de cookie requiere diseño. |
| P1 | Tres contextos frontend idénticos, variantes `producto`/`producto-b`, componentes de 700–900 líneas y muchos `any`. | Cambios divergentes, bugs de hooks y navegación lenta. | Consolidar fuente de verdad, extraer subcomponentes/hooks por responsabilidad, tipos de contrato y server-state explícito. | Mantenimiento y testabilidad mejores. | Refactor gradual con tests de comportamiento. |
| P1 | 192 specs backend pero 188 son `toBeDefined`; e2e generado; no tests frontend; comandos de calidad fallan/no son fiables. | Falsa sensación de cobertura y regressions sin detector. | Tests por comportamiento, DB efímera, suite API de permisos, Vitest/UI; separar typecheck/lint/test/coverage. | Confianza real para refactor y deploy. | Tiempo inicial de fixtures/mocks y CI. |
| P1 | Dependencias con vulnerabilidades critical/high, Node 20 EOL, package managers mezclados. | Riesgo conocido y builds no homogéneos. | Active/Maintenance LTS, package manager único, lockfile, audit/SCA gate y actualización incremental. | Seguridad y reproducibilidad. | Mantenimiento periódico. |
| P2 | Docker final root, sin healthcheck, sin assets de OCR/PDF; frontend Docker solo dev. | El artefacto puede fallar en runtime o quedar expuesto. | Imagen prod no-root, assets explícitos, health/smoke test y frontend estático. | Deploy verificable. | Dockerfile/CI algo más detallado. |
| P2 | Readmes template, SQL backups dentro de `src`, sin CI/IaC/runbooks. | Onboarding y recuperación dependen de conocimiento tácito; posibles datos sensibles en repo. | Documentación real, pipeline mínimo, backups cifrados fuera de Git y runbooks. | Operación sostenible. | Disciplina de documentación. |

## A.3 Evidencia de alcance auditado

- Frontend: React 19, TypeScript/Vite, aproximadamente 47 mil líneas en componentes, organizado en dominios de negocio; no tiene tests de frontend. `npm run build` falló con 6 errores TypeScript y `npm run lint` informó 176 errores y 219 warnings.
- Backend: NestJS 11, TypeORM/MySQL, alrededor de 1.280 fuentes TypeScript de aplicación, 102 controllers y 525 rutas identificadas. Tiene DTOs, mappers, repositorios/adapters, migraciones y módulos por dominio.
- Tests backend: 192 specs; 188 contienen esencialmente el test de existencia. Una ejecución completa observada falló en 122 suites / 119 tests (principalmente specs que crean providers Nest sin mocks) y la cobertura emitida fue 10,22 % de statements, contaminada por artefactos generados. El e2e generado solo prueba `GET /` y no reproduce bootstrap, auth ni prefijo API.
- Operación: no se detectaron workflows CI/CD, hooks de calidad, configuración de observabilidad, health/readiness ni documentación específica de producto. El backend posee dos repositorios/raíces anidadas y el frontend otro repo, una topología que debe hacerse explícita en futuros proyectos.
- Dependencias: auditorías efectuadas durante la revisión reportaron vulnerabilidades de producción en ambos lados (frontend: 1 crítica, 5 altas, 2 moderadas; backend: 1 crítica, 35 altas, 29 moderadas, 5 bajas). Es un snapshot temporal: repetir en cada CI.

## A.4 Fuentes actuales consultadas

- [OWASP API Security — Broken Function Level Authorization](https://owasp.org/API-Security/editions/2023/en/0xa5-broken-function-level-authorization/)
- [OWASP Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)
- [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
- [NestJS: Validation](https://docs.nestjs.com/techniques/validation), [Helmet](https://docs.nestjs.com/security/helmet) y [Rate Limiting](https://docs.nestjs.com/security/rate-limiting)
- [TypeORM: Transactions](https://typeorm.io/docs/advanced-topics/transactions/)
- [Docker: Build secrets](https://docs.docker.com/build/building/secrets/)
- [Node.js release lifecycle](https://nodejs.org/en/about/previous-releases)
- [TanStack Query](https://tanstack.com/query/latest/docs/framework/react/overview) y [Vitest](https://vitest.dev/guide/)
- [OpenTelemetry para Node.js](https://opentelemetry.io/docs/languages/js/getting-started/nodejs/)
