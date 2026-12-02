# Registros de decisiones de arquitectura

Formato MADR corto: Estado, Contexto, Decisión, Consecuencias, Alternativas consideradas. Los
propuestos agregan "Condiciones de aceptación": lo que tiene que pasar para darlos por aceptados.

- **Aceptado:** la decisión está implementada y cubierta por tests.
- **Propuesto:** es la recomendación para AWS. El código no depende de ella (ADR 0001) y nada
  se desplegó todavía.

| #                                                                     | Decisión                                                                               | Estado    |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | --------- |
| [0001](0001-capacidades-hexagonales-y-servicios-detras-de-puertos.md) | Capacidades con regla hexagonal; los servicios quedan detrás de puertos                | aceptado  |
| [0002](0002-la-ejecucion-es-la-fuente-de-verdad.md)                   | La ejecución es la fuente de verdad; "al menos una vez" con operaciones idempotentes   | aceptado  |
| [0003](0003-slots-por-hash-y-planificacion-justo-a-tiempo.md)         | Reparto en 1.440 slots por hash y planificación justo a tiempo                         | aceptado  |
| [0004](0004-exclusion-por-proveedor-grupo-fifo-mas-lease.md)          | Exclusión por proveedor: grupo FIFO más lease con vencimiento                          | aceptado  |
| [0005](0005-el-backoff-vive-en-la-ejecucion.md)                       | El backoff vive en la ejecución; una bomba reencola los reintentos                     | aceptado  |
| [0006](0006-clasificacion-de-errores-con-alcance.md)                  | Clasificación de errores en una función pura, con alcance de registro o de proveedor   | aceptado  |
| [0007](0007-dia-operativo-con-vencimiento-y-conciliacion.md)          | Día operativo de 24 horas fijas, con vencimiento, y conciliación como red de seguridad | aceptado  |
| [0008](0008-suites-de-contrato-y-simulador-determinista.md)           | Verificación con suites de contrato por puerto y un simulador determinista             | aceptado  |
| [0009](0009-cola-sqs-fifo-con-un-grupo-por-proveedor.md)              | Cola: SQS FIFO con un grupo de mensajes por proveedor                                  | propuesto |
| [0010](0010-workers-en-fargate-planificador-en-lambda.md)             | Cómputo: workers en ECS Fargate; planificador y conciliación en Lambda                 | propuesto |
| [0011](0011-estado-en-postgresql-gestionado.md)                       | Estado en PostgreSQL gestionado; respuestas grandes en S3                              | propuesto |
| [0012](0012-api-de-operaciones-interna-con-un-token.md)               | API de operaciones interna, con un token compartido y errores RFC 7807                 | aceptado  |

Las cifras de precios y límites de AWS que citan los ADR 0009 a 0011 se verificaron el
2026-12-01 contra la documentación oficial y la API de lista de precios de AWS.
