# 0009 — Cola: SQS FIFO con un grupo de mensajes por proveedor

- Estado: propuesto (2026-12-01)

## Contexto

Entre el planificador y los workers hace falta un medio que:

- entregue al menos una vez y reentregue solo si el worker muere;
- no entregue dos mensajes del mismo proveedor a la vez (primera barrera de ADR 0004);
- permita "esperar" sin perder el mensaje, y aparte los mensajes que nadie logra procesar;
- soporte 12 mensajes por segundo hoy y N veces eso después.

El adaptador de SQS ya existe y pasa la suite de contrato contra ElasticMQ. Lo que se decide acá
es el servicio en AWS y su configuración.

Hechos del servicio, verificados en la documentación oficial el 2026-12-01:

| Hecho                                                                                                       | Valor                                     |
| ----------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| Mientras un mensaje de un grupo está en vuelo, no se entrega otro del mismo grupo                           | sí                                        |
| Demora por mensaje en FIFO                                                                                  | no existe; solo por cola                  |
| Ventana de deduplicación                                                                                    | 5 minutos                                 |
| Rendimiento por partición                                                                                   | 300 llamadas/s; 3.000 mensajes/s en lotes |
| Modo de alto rendimiento, us-east-1 / sa-east-1                                                             | 700.000 / 45.000 mensajes/s en lotes      |
| Mensajes en vuelo                                                                                           | 120.000                                   |
| **Ventana de examen:** la cola mira los primeros 120.000 mensajes para decidir qué grupos están disponibles | 120.000                                   |
| Visibilidad máxima / retención máxima / tamaño máximo                                                       | 12 h / 14 días / 1 MiB                    |
| Precio en us-east-1 y sa-east-1                                                                             | US$ 0,50 por millón de pedidos            |

## Decisión

- Una cola **SQS FIFO**. `MessageGroupId` = proveedor. `MessageDeduplicationId` explícito
  (registro, fecha, intento, proveedor y, en reenvíos, la hora programada); la deduplicación por
  contenido queda apagada.
- Visibilidad de 180 s (ADR 0004). Cola de descartados FIFO con `maxReceiveCount` 10, por encima
  de `MAX_HOLDS_PER_MESSAGE`.
- El mensaje lleva solo `{ recordId, provider, businessDate, attempt }`. El `body` del registro
  no viaja por la cola: el worker lo lee del catálogo.
- Cifrado en reposo. Modo de alto rendimiento apagado hasta que el volumen lo pida.
- El planificador mantiene la cola corta (ADR 0003). Es una condición del diseño, no un detalle.

## Consecuencias

- La exclusión por grupo la da el servicio; no hay que construirla ni operarla.
- Costo: unos 2,1 pedidos por consulta (1/10 de envío en lote, una recepción, un borrado), es
  decir 63 millones al mes y **cerca de US$ 32 mensuales** con 1M de consultas por día, más las
  recepciones vacías.
- **Riesgo principal: la ventana de examen.** Si los primeros 120.000 mensajes de la cola
  pertenecen a proveedores que no avanzan (pausados, o con más carga de la que entra en el día),
  los mensajes de los demás proveedores **dejan de entregarse** aunque estén sanos. Con 1M por
  día y el proveedor más grande del ejemplo (181 registros por minuto) eso tarda unas 11 horas
  de pausa; con 10 veces el volumen, poco más de una hora.
  - Mitigación disponible hoy: `MAX_HOLDS_PER_MESSAGE=1`, que estaciona de inmediato los
    mensajes de un proveedor pausado y vacía su grupo (ADR 0005).
  - Mitigación no construida: que el planificador no encole para proveedores pausados, y un
    control de admisión para proveedores que no entran en el día.
  - Detección: alarma sobre mensajes visibles y sobre la antigüedad del mensaje más viejo.
- SQS no publica métricas por grupo. El atraso por proveedor hay que calcularlo desde el
  almacén de estado.
- Nada de esto corrió todavía contra SQS real (ADR 0008).

## Condiciones de aceptación

Esta decisión pasa a "aceptado" cuando se cumplan las tres:

1. La suite de contrato de `ExecutionQueue` / `ExecutionInbox` pasa contra una cola SQS FIFO real,
   incluido el caso de la ventana de deduplicación que hoy se saltea por necesitar 5 minutos.
2. Un día completo en staging con 1.000.000 de registros termina sin violaciones de I1, medido
   por la API simulada desplegada.
3. Una prueba que pausa al proveedor más grande durante horas muestra que los demás proveedores
   siguen recibiendo mensajes, con la mitigación `MAX_HOLDS_PER_MESSAGE=1` aplicada si hace
   falta, y que la alarma de mensajes visibles salta antes de los 120.000.

## Alternativas consideradas

- **SQS estándar más el lease.** Más rendimiento y demora por mensaje, pero los workers compiten
  por proveedores ocupados (ADR 0004). Volvería a ser candidata con concurrencia por proveedor
  mayor a 1.
- **Una cola por proveedor.** Aísla a cada proveedor de la ventana de examen, a cambio de
  administrar colas y consumidores dinámicos. Es la salida si el riesgo de arriba se confirma en
  producción para los proveedores más grandes.
- **Kinesis Data Streams con el proveedor como clave de partición.** Ordena por shard, pero no
  tiene confirmación ni visibilidad por mensaje: un registro que falla frena al shard entero, y
  varios proveedores comparten shard. Descartada.
- **Sin cola: los workers consultan la tabla de ejecuciones (`FOR UPDATE SKIP LOCKED`).** Un
  servicio menos, y viable si el estado queda en Postgres. Ata el rendimiento a la base, exige
  crear el millón de filas por adelantado y deja la reentrega y los descartes por nuestra
  cuenta. Descartada mientras la elección del almacén siga abierta (ADR 0011).
- **Step Functions con Distributed Map.** Ver ADR 0003.
- **Amazon MQ (RabbitMQ) con consumidor único por cola.** Un broker que operar para obtener lo
  que SQS FIFO da administrado.
