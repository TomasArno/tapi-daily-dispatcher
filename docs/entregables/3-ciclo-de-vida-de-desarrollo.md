# Entregable 3: ciclo de vida de desarrollo

[Índice de la entrega](../README.md) · [1. Diagrama de arquitectura](1-diagrama-de-arquitectura.md) ·
[2. Justificación de las decisiones](2-justificacion-de-decisiones.md) ·
[4. Plan de desarrollo](4-plan-de-desarrollo.md)

## 1. El ciclo completo

```mermaid
flowchart LR
  A0["Pedidos y preguntas<br/>priorizados"] --> A["Especificación<br/>e invariantes"]
  A --> B["ADR por decisión"]
  B --> C["Test primero<br/>código después"]
  C --> D["Branch corta y<br/>pull request chico"]
  D --> E["CI: secretos, lint, tipos,<br/>unitarios y contract tests,<br/>simulador, integración,<br/>punta a punta, imagen"]
  E --> F["Code review y<br/>aprobación"]
  F --> G["main: imagen<br/>con el SHA del commit"]
  G --> P["Publicación en ECR"]
  P --> I["staging:<br/>carga y fallas"]
  I --> J{"Aprobación<br/>a producción"}
  J --> K["Producción<br/>gradual"]
  K --> L["Informe del día,<br/>alarmas y on-call"]
  L -. "lo que se aprende" .-> A0
  K -. "rollback:<br/>imagen anterior" .-> P
```

| Etapa                 | Qué se hace                                                                                                                                                                                                                                                                                                                  |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Entrada de requisitos | Cada pedido nuevo se escribe como supuesto, requisito o cambio de un ADR. Se ordenan primero los que tocan I1 a I6 y los [objetivos operativos](../diseno.md#objetivos-operativos).                                                                                                                                          |
| Requisitos            | [Supuestos explícitos y preguntas abiertas](../diseno.md#3-supuestos-y-preguntas-abiertas). Invariantes escritos antes que el código.                                                                                                                                                                                        |
| Diseño                | Especificación como única fuente de verdad. Un ADR por decisión con alternativas reales.                                                                                                                                                                                                                                     |
| Construcción          | Reglas de arquitectura escritas, cada una con su forma de verificarse ([reglas-de-arquitectura.md](../reglas-de-arquitectura.md)). Las de capas, tiempo y azar las aplica el lint; la de métricas, los tipos; la de un rol por archivo, un test de estructura.                                                               |
| Tests                 | Unitarios, contract tests por port, de propiedades, simulador, integración y punta a punta.                                                                                                                                                                                                                                  |
| CI                    | GitHub Actions con Postgres y ElasticMQ como servicios. Corre búsqueda de secretos, `pnpm audit`, lint, formato, tipos, unitarios con cobertura, los escenarios del simulador, integración, punta a punta y la construcción de la imagen. Los tests de integración fallan si el servicio no responde, en lugar de saltearse. |
| Code review           | Pull requests chicos con plantilla (qué, por qué, cómo verificarlo). `CODEOWNERS` por zona: dominio, esquema, colas y cadena de suministro. Un review independiente con contexto limpio, cuyos hallazgos se verifican contra el código, y la aprobación de una persona antes de integrar.                                    |
| Entrega               | El CI construye una imagen Docker por commit y la publica en ECR. Las dependencias van en versión exacta y Dependabot las actualiza. La infraestructura de cada entorno se describe como código.                                                                                                                             |
| Deploy                | Migraciones solo hacia adelante antes de cada versión. Deploy gradual con graceful shutdown ([sección 4](#4-entornos-y-deploy)).                                                                                                                                                                                             |
| Salida a producción   | Gradual: primero un proveedor y después tandas ([plan de desarrollo, etapas 6 y 7](4-plan-de-desarrollo.md#2-etapas)). Cada paso avanza, se frena o hace rollback según los [objetivos operativos](../diseno.md#objetivos-operativos).                                                                                       |
| Seguridad             | Controles en el CI y revisión del equipo de seguridad antes de producción ([sección 6](#6-seguridad-en-el-ciclo)).                                                                                                                                                                                                           |
| Versionado            | La imagen lleva el SHA del commit como versión; las notas de versión se arman con los commits ([sección 7](#7-versionado-y-notas-de-versión)).                                                                                                                                                                               |
| Operación             | Informe del día, alarmas con su fuente y su acción ([operación y seguridad](../diseno.md#6-operación-y-seguridad)).                                                                                                                                                                                                          |
| On-call e incidentes  | Quién responde a una alarma, cómo se contiene y cómo se revisa un incidente ([sección 8](#8-on-call-e-incidentes)).                                                                                                                                                                                                          |

## 2. Branches, aprobación y rollback

- **Branches.** Desarrollo sobre `main` con branches cortas, de uno o dos días, y un pull request
  por cambio. `main` está protegida: exige el CI en verde y la aprobación de un dueño de la zona
  según `CODEOWNERS`. No hay branches de entorno.
- **Artefacto único.** El CI construye la imagen de cada commit de `main` y la publica en ECR con
  el SHA como etiqueta. Esa misma imagen se deploya en staging y en producción. Lo que cambia entre
  entornos es la configuración ([sección 4](#4-entornos-y-deploy)).
- **Pase a producción.** Lo aprueban un dueño del código y la persona de on-call, con la protección
  de entornos de GitHub. Antes se mira el día en staging: informe de conciliación, violaciones de
  I1 vistas por el mock de la API interna y alarmas.
- **Rollback de la imagen.** Se vuelve a deployar la imagen anterior. ECS lo hace solo si las
  tasks nuevas no quedan sanas. El planner y el reconciler vuelven a su versión anterior de Lambda. El
  rollback no corre el migrator: el de la imagen anterior rechaza un historial de migraciones más
  nuevo que el suyo, y los procesos sí aceptan un esquema por delante.
- **Rollback de una migración.** No hay migraciones hacia atrás. Cada cambio de esquema se hace en
  dos pasos: primero se expande (columnas o tablas nuevas, opcionales) y la versión nueva escribe
  en las dos formas; en una versión posterior, cuando ya no corre la anterior, se contrae. Como un
  esquema por delante del código es válido, volver a la imagen anterior no exige tocar la base. Una
  migración equivocada se corrige con otra migración hacia adelante.
- **Interruptor de emergencia.** Un proveedor con problemas se pausa solo: un 429 o un 503
  respetando `Retry-After`, un 401 o un 403, el circuit breaker y el cooldown tras un timeout. Para
  frenar todo: llevar el servicio de workers a 0 tasks y desactivar el schedule del planner. Lo
  pendiente vence al cierre y queda en el informe del día.

## 3. Qué corre en cada cambio

| Control                                 | Comando                 | Alcance                                                                                     |
| --------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------- |
| Lint, formato, tipos, unitarios y build | `pnpm gate`             | reglas de capas incluidas; corre `pnpm test` por dentro                                     |
| Unitarios y contract tests              | `pnpm test`             | adapters en memoria, sin Docker                                                             |
| Cobertura con pisos                     | `pnpm test:coverage`    | pisos para dominio y aplicación; es lo que corre el CI                                      |
| Integración                             | `pnpm test:integration` | contra Postgres y ElasticMQ                                                                 |
| Punta a punta                           | `pnpm test:e2e`         | un día completo                                                                             |
| Simulador                               | `pnpm simulate`         | todas las fallas a la vez, con semilla; el CI corre los siete escenarios con `--preset all` |

## 4. Entornos y deploy

| Entorno    | Para qué                                                | API interna                                                                       | Datos                                             |
| ---------- | ------------------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------- |
| Local      | Desarrollo, tests y la demo con `compose.yaml`          | Mock de la API interna (`tools/mock-internal-api`)                                | Sintéticos, cargados con `pnpm seed`              |
| Staging    | Un día completo contra SQS y RDS reales, carga y fallas | Mock de la API interna deployado. Nunca la real con los proveedores de producción | Sintéticos. Sin copias ni extractos de producción |
| Producción | La operación diaria                                     | API interna real                                                                  | La tabla real de registros, con su `body`         |

- **Datos en staging.** El `body` de los registros y las respuestas pueden tener datos personales
  (supuestos S16 y S21 del [diseño](../diseno.md#sobre-la-tabla-de-registros)). Por eso staging usa
  datos sintéticos y nunca una copia de producción.
- **Staging no llama a la API real.** El lease cubre solo a este sistema (supuesto S9 e invariante
  I1 del [diseño](../diseno.md#sobre-la-api-interna) y de la
  [especificación](../especificacion.md)). Si staging y producción llamaran a la API real para el
  mismo proveedor, habría dos dispatchers sin coordinación y podría haber dos llamadas in-flight a
  la vez. Para probar la autenticación de las requests se pide al equipo de la API un destino de
  prueba que no llegue a ningún proveedor.
- **Staging corre como producción.** Usa la misma imagen y las mismas
  [protecciones](../diseno.md#63-seguridad): el mock de la API interna atiende por HTTPS y la base
  exige TLS.
- **Deploy.**
  1. El CI construye la imagen de cada commit de `main`.
  2. La publica en ECR con el SHA como etiqueta.
  3. Se deploya esa imagen en staging: primero la task única del migrator, después los servicios de
     ECS y las Lambdas.
  4. Con la aprobación de la sección 2 se deploya la misma imagen en producción.

  La infraestructura de cada entorno se describe como código
  ([etapa 4 del plan](4-plan-de-desarrollo.md#2-etapas)).

## 5. Definición de listo y de terminado

**Listo para empezar** un cambio:

- Dice qué requisito, supuesto, invariante o ADR toca.
- Tiene un criterio de aceptación que se puede correr: un test o un comando con su salida esperada.
- Si cambia una decisión, está previsto el ADR (skill `write-adr`). Si toca dispatch, planificación
  o cierre del día, está previsto revisarlo contra I1 a I6 (skill `check-invariants`).

**Terminado** cuando se cumple todo lo que sigue. Es la lista de
[`.github/pull_request_template.md`](../../.github/pull_request_template.md):

- `pnpm gate` en verde.
- `pnpm simulate` termina en `RESULT ok: every invariant held`, con las mismas llamadas salvo que el
  cambio altere el comportamiento a propósito.
- `pnpm test:integration` y `pnpm test:e2e` pasan si cambió un adapter, el esquema o un proceso.
- La especificación y los ADR reflejan lo que cambió.
- Nada loguea cuerpos de registros, respuestas de la API ni secrets, y las métricas nuevas están en
  el catálogo.
- Si cambiaron las dependencias o los scripts de `package.json`, el cambio lo dice.

## 6. Seguridad en el ciclo

- En cada ejecución del CI: búsqueda de secretos con gitleaks, `pnpm audit` y análisis estático
  de seguridad del código.
- Lint estricto con reglas de capas, y tests de estructura que controlan los límites entre módulos.
- Dependencias en versión exacta, actualizadas por Dependabot cada semana.
- La imagen no corre como root y se escanea al publicarla en ECR.
- En producción la configuración exige HTTPS hacia la API y TLS hacia la base, y cada componente
  tiene permisos mínimos ([diseño, sección 6.3](../diseno.md#63-seguridad)).
- Antes de la salida a producción, el equipo de seguridad revisa los permisos y el manejo de datos
  personales.

## 7. Versionado y notas de versión

- **Versión.** Cada imagen lleva el SHA del commit, y el código lo escribe en los logs. Con eso se
  sabe qué versión corre cada proceso.
- **Mensajes de commit.** Siguen Conventional Commits, así que cada cambio dice su tipo.
- **Notas de versión.** Para cada deploy se arman con los commits entre la imagen
  anterior y la nueva. Siempre dicen si hay una migración de esquema, una variable de configuración
  nueva o un cambio en la especificación, porque son los datos que hacen falta para el rollback de
  la sección 2.

## 8. On-call e incidentes

- **Con qué se cuenta.** La tabla de alarmas del [diseño](../diseno.md#61-observabilidad), con su
  fuente, su umbral y qué hacer; el informe del día; los chequeos de salud y el graceful shutdown
  ([diseño, sección 6.2](../diseno.md#62-startup-conexiones-y-graceful-shutdown)).
- **Quién responde.** En la etapa 6 del plan responde el equipo que construyó el sistema. En la
  etapa 7 se suma el on-call que fije tapi.
- **Cómo se atiende.**
  1. Se detecta por una alarma o por el informe del día.
  2. Se contiene: se mira si el proveedor afectado ya se pausó solo o, si el problema es
     general, se frena todo (sección 2).
  3. Se diagnostica con los logs. Una consulta por `correlationId` junta las dos puntas de una
     llamada.
  4. Se corrige hacia adelante o se vuelve a la imagen anterior (sección 2).
  5. Se revisa después. La revisión termina con un test de regresión y, si cambió una decisión, con
     un ADR nuevo o actualizado.

## 9. Uso de agentes de IA

El desarrollo usa agentes de IA con un método fijado de antemano en la sección 9 de
[reglas-de-arquitectura.md](../reglas-de-arquitectura.md#9-trabajo-con-agentes-de-ia):

- **Primero la especificación y las reglas.** La [especificación](../especificacion.md) y las reglas
  de arquitectura se escriben antes que el código y son el encargo de cada agente. Definen qué es
  "terminado" sin depender de lo que el agente interprete.
- **Reglas que se verifican solas.** Las reglas que más se rompen las controlan el lint (capas,
  imports entre capacidades, reloj y azar, `switch` exhaustivo, JSDoc), los tipos (catálogo de
  métricas) y tests de estructura (un rol por archivo, límites de arquitectura), sin depender de la
  atención del agente.
- **Contexto mínimo y archivos propios.** Cada agente recibe la especificación, las reglas y los
  archivos de su tarea. Dos agentes no escriben los mismos archivos a la vez.
- **Modelo y esfuerzo según el riesgo.** El modelo más capaz para el dominio, la exclusión y el
  simulador; uno más barato para el andamiaje y los cambios mecánicos.
- **Code review con contexto limpio.** Un agente que no escribió el código lo revisa viendo solo la
  especificación y el código. Cada hallazgo se verifica contra el código antes de aceptarlo.
- **Controles antes de dar por terminado.** Un cambio se da por terminado con `pnpm gate` en verde,
  y cuando toca la exclusión, con el simulador. Los resultados se informan tal cual salieron.
- **Quién decide.** Los agentes proponen alternativas y la persona que responde por el sistema elige
  entre ellas. Cada decisión queda en un ADR con sus alternativas.

Artefactos versionados que sostienen el método:

- [`CLAUDE.md`](../../CLAUDE.md): las reglas que se rompen fácil y la lista de comportamientos
  intencionales que a primera vista parecen un bug. Es lo primero que lee cualquier agente que
  trabaje en el repositorio.
- `.claude/skills/`, procedimientos del proyecto que un agente carga cuando la tarea lo pide:
  - `verify-change`: qué controles correr antes de dar un cambio por terminado y cómo informarlos.
  - `check-invariants`: revisar un cambio en el dispatch, la planificación o la conciliación contra
    I1 a I6.
  - `change-error-classification`: agregar o cambiar una fila de la tabla de errores, con su test y
    su documentación.
  - `add-port-adapter`: agregar o cambiar un port con su adapter en memoria, el real y los
    contract tests.
  - `add-migration`: cambiar el esquema con migraciones solo hacia adelante.
  - `write-adr`: registrar una decisión con alternativas reales en `docs/adr`.

Cada error que encuentran el simulador
([ADR 0008](../adr/0008-suites-de-contrato-y-simulador-determinista.md)) o el code review queda
primero como test de regresión y después se corrige.
