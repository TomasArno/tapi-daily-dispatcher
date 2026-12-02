# Registros de decisiones de arquitectura

Formato MADR corto: Estado, Contexto, Decisión, Consecuencias, Alternativas consideradas. Los
propuestos agregan "Condiciones de aceptación": lo que tiene que pasar para darlos por aceptados.

- **Aceptado:** la decisión está implementada y cubierta por tests.
- **Propuesto:** es la recomendación para AWS. El código no depende de ella (ADR 0001) y nada se
  deployó todavía.

| #                                                                     | Decisión                                                                                | Estado    |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | --------- |
| [0001](0001-capacidades-hexagonales-y-servicios-detras-de-puertos.md) | Capacidades con regla hexagonal; los servicios quedan detrás de ports                   | aceptado  |
| [0002](0002-la-ejecucion-es-la-fuente-de-verdad.md)                   | La ejecución es la fuente de verdad; entrega at-least-once con operaciones idempotentes | aceptado  |
| [0003](0003-slots-por-hash-y-planificacion-justo-a-tiempo.md)         | Reparto en 1.440 slots por hash y planificación justo a tiempo                          | aceptado  |
| [0004](0004-exclusion-por-proveedor-grupo-fifo-mas-lease.md)          | Exclusión por proveedor: message group más lease con vencimiento                        | aceptado  |
| [0005](0005-el-backoff-vive-en-la-ejecucion.md)                       | El backoff vive en la ejecución; el planner reencola los reintentos vencidos            | aceptado  |
| [0006](0006-clasificacion-de-errores-con-alcance.md)                  | Clasificación de errores en una función pura, con alcance de registro o de proveedor    | aceptado  |
| [0007](0007-dia-operativo-con-vencimiento-y-conciliacion.md)          | Día operativo de 24 horas fijas, con vencimiento, y conciliación como red de seguridad  | aceptado  |
| [0008](0008-suites-de-contrato-y-simulador-determinista.md)           | Verificación con contract tests por port y un simulador determinista                    | aceptado  |
| [0009](0009-cola-sqs-fifo-con-un-grupo-por-proveedor.md)              | Cola: SQS FIFO con un message group por proveedor                                       | propuesto |
| [0010](0010-workers-en-fargate-planificador-en-lambda.md)             | Cómputo: workers en ECS Fargate; planner y reconciler en Lambda                         | propuesto |
| [0011](0011-estado-en-postgresql-gestionado.md)                       | Estado en PostgreSQL gestionado; respuestas grandes en S3                               | propuesto |

Las cifras de precios y límites de AWS que citan los ADR 0009 a 0011 se verificaron el 2026-12-01
contra la documentación oficial y la API de lista de precios de AWS. Las que se agregaron el
2026-12-02 (timeout máximo de Lambda, ventana de 120.000 mensajes de SQS FIFO, precio y duración de
Step Functions, timeouts de integración de API Gateway) se verificaron ese día en la documentación
oficial.
