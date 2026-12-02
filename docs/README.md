# Entrega del desafío técnico

Respuesta al [desafío técnico de tapi](enunciado.md): un despachador que hace una consulta por día
a una API interna por cada registro de una tabla, repartidas a lo largo del día, con manejo de
errores y sin dos llamadas simultáneas al mismo proveedor.

| Criterio del enunciado                            | Entregable                                                                         | Qué tiene                                                                                                              |
| ------------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Diagrama de arquitectura claro y bien documentado | [1. Diagrama de arquitectura](entregables/1-diagrama-de-arquitectura.md)           | Vista general, arquitectura en AWS, componentes, interfaces, estados y siete flujos, con los de falla                  |
| Justificación de las decisiones arquitectónicas   | [2. Justificación de las decisiones](entregables/2-justificacion-de-decisiones.md) | Una fila por decisión con lo que se descartó, los servicios de AWS uno por uno y los cuatro puntos que más se discuten |
| Ciclo de vida de desarrollo                       | [3. Ciclo de vida de desarrollo](entregables/3-ciclo-de-vida-de-desarrollo.md)     | Del requisito a producción: branches, controles de cada cambio, aprobación, deploy, rollback y uso de agentes de IA    |
| Plan de desarrollo                                | [4. Plan de desarrollo](entregables/4-plan-de-desarrollo.md)                       | Ocho etapas, en orden, con los componentes de cada una                                                                 |

## Estado

- Construido y probado: toda la lógica, en Docker con Postgres y un emulador de SQS.
- Propuesta sin deployar: la parte de AWS.
- El código del repositorio corresponde a las etapas 2 y 3 del [plan](entregables/4-plan-de-desarrollo.md#2-etapas), con adapters locales.
- Lo que falta: [límites conocidos](diseno.md#7-límites-conocidos-y-lo-que-no-está-construido).

## Dónde se responde cada punto del enunciado

| Punto del enunciado                                   | Dónde se responde                                                                                                                                                                                                                         |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Una consulta diaria por registro, repartida en el día | [Cómo se reparte el día](entregables/2-justificacion-de-decisiones.md#42-cómo-se-reparte-el-día-y-por-qué-no-se-encola-todo-al-empezar), [flujo de una consulta](entregables/1-diagrama-de-arquitectura.md#51-una-consulta-que-sale-bien) |
| Guardar el resultado en una base de datos             | [Entidades y estados](entregables/1-diagrama-de-arquitectura.md#4-entidades-y-estados), [ADR 0002](adr/0002-la-ejecucion-es-la-fuente-de-verdad.md)                                                                                       |
| Errores que se reintentan y errores que no            | [Qué se reintenta y qué no](entregables/2-justificacion-de-decisiones.md#43-qué-se-reintenta-y-qué-no), [flujo de un error retryable](entregables/1-diagrama-de-arquitectura.md#52-un-error-retryable)                                    |
| Evitar concurrencia a un mismo proveedor              | [Por qué el message group no alcanza](entregables/2-justificacion-de-decisiones.md#41-por-qué-el-message-group-no-alcanza), [ADR 0004](adr/0004-exclusion-por-proveedor-grupo-fifo-mas-lease.md)                                          |
| Todo el stack de AWS                                  | [Arquitectura en AWS](entregables/1-diagrama-de-arquitectura.md#1-arquitectura-en-aws), [servicios elegidos](entregables/2-justificacion-de-decisiones.md#3-servicios-de-aws-elegidos)                                                    |
| 1 millón de filas, que puede escalar N veces          | [Capacidad y escala](diseno.md#5-capacidad-y-escala)                                                                                                                                                                                      |
| Todos los servicios en la misma región y cuenta       | [Arquitectura en AWS](entregables/1-diagrama-de-arquitectura.md#1-arquitectura-en-aws), [seguridad](diseno.md#63-seguridad)                                                                                                               |
| La API interna ejecuta dos lambdas                    | [Por qué importan las dos lambdas](diseno.md#por-qué-importan-las-dos-lambdas), [flujo de un timeout](entregables/1-diagrama-de-arquitectura.md#55-timeout-o-504-con-cooldown-del-proveedor)                                              |

## Otras preguntas que responde la entrega

| Pregunta                                        | Dónde                                                                                                                                                                      |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ¿Cómo se entendió el problema?                  | [Contexto y resumen](diseno.md#1-contexto-y-resumen) y [requisitos](diseno.md#2-requisitos)                                                                                |
| ¿Qué se supuso donde el enunciado no dice nada? | [Supuestos y preguntas abiertas](diseno.md#3-supuestos-y-preguntas-abiertas): cada supuesto dice qué cambia si resulta falso y qué hay que preguntarle al equipo de la API |
| ¿Qué casos borde se contemplaron?               | [Casos borde y fallas](diseno.md#4-casos-borde-y-fallas)                                                                                                                   |
| ¿Hasta dónde escala y qué se rompe primero?     | [Capacidad y escala](diseno.md#5-capacidad-y-escala)                                                                                                                       |
| ¿Cómo se opera y cómo se protege?               | [Operación y seguridad](diseno.md#6-operación-y-seguridad)                                                                                                                 |
| ¿Qué quedó afuera?                              | [Límites conocidos y lo que no está construido](diseno.md#7-límites-conocidos-y-lo-que-no-está-construido)                                                                 |
| ¿Cómo se comprueba lo que dicen los documentos? | [Cómo comprobarlo](diseno.md#8-cómo-comprobar-lo-que-dice-este-documento) y el [README del repositorio](../README.md)                                                      |

## El resto de la documentación

| Documento                                              | Para qué                                                                                                                    |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| [enunciado.md](enunciado.md)                           | El texto del desafío tal como llegó.                                                                                        |
| [diseno.md](diseno.md)                                 | La base de los cuatro entregables: problema, requisitos, supuestos, casos borde, capacidad, operación y seguridad, límites. |
| [especificacion.md](especificacion.md)                 | El comportamiento exacto: invariantes I1 a I6, máquina de estados, tabla de errores, use cases y ports.                     |
| [adr/](adr/README.md)                                  | Once decisiones, una por archivo, con contexto, alternativas y consecuencias.                                               |
| [reglas-de-arquitectura.md](reglas-de-arquitectura.md) | Las reglas del código y cómo se verifica cada una.                                                                          |
| [README del repositorio](../README.md)                 | Cómo correr y verificar el código (en inglés).                                                                              |
