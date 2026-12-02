# 0005. El backoff vive en la ejecución; el planner reencola los reintentos vencidos

- Estado: aceptado (2026-11-30)

## Contexto

Un retry tiene que esperar (backoff exponencial con jitter). En una cola FIFO eso choca con tres
hechos del servicio:

- SQS FIFO **no admite demora por mensaje**; solo una demora a nivel de cola.
- Dejar el mensaje invisible para que "espere" bloquea a **todo su message group**: un registro que
  falló frenaría a los demás registros del mismo proveedor durante su espera.
- Cada vez que un mensaje vuelve a recibirse suma al receive count que lo manda a la dead-letter
  queue (DLQ).

Hay dos esperas distintas que no conviene mezclar: la de **un registro** que falló (los demás pueden
seguir) y la de **un proveedor** que no está disponible (nadie debe seguir).

## Decisión

- **Espera de un registro: en la base.** El intento fallido deja la ejecución en
  `retry_scheduled` con `nextAttemptAt` y se hace ack del mensaje. El message group queda libre.
- **`PumpDueRetries`**, en cada tick del planner, lista las ejecuciones vencidas, encola el intento
  siguiente y **después** marca `retryEnqueuedAt`. Si el proceso muere en el medio, el retry se
  duplica; nunca se pierde.
- El deduplication ID de un reenvío incluye `nextAttemptAt`. Un intento pospuesto vuelve a la cola con
  el mismo número de intento y, sin ese sufijo, la ventana de 5 minutos lo descartaría.
- Demora: _full jitter_ sobre `base × 2^(intento−1)`, con piso y techo. Nunca antes de que termine
  la pausa del proveedor. Acotada por `maxAttempts` y por el vencimiento del día.
- **Espera de un proveedor: en la cola.** Si el proveedor está pausado o su lease está tomado, el
  worker retiene el mensaje (`ChangeMessageVisibility`, que cambia el visibility timeout) y todo el message group espera.
- Un mensaje se retiene mientras su receive count sea menor que `MAX_HOLDS_PER_MESSAGE` (con 3,
  dos retenciones). En la recepción siguiente la ejecución queda **pospuesta**: sigue
  `retry_scheduled` hasta el fin de la pausa, sin consumir un intento, y se hace ack del mensaje.
  Así una pausa larga no manda mensajes a la DLQ.

## Consecuencias

- La precisión de un retry es la del tick del planner: 15 s como proceso, 1 minuto con EventBridge
  Scheduler. Con demoras mínimas de 5 s y base de 30 s es aceptable.
- Los retries pierden el orden relativo dentro del proveedor. No importa: los registros son
  independientes entre sí.
- La tabla de ejecuciones necesita un índice parcial sobre los retries pendientes, y hay una
  consulta más por tick.
- `MAX_HOLDS_PER_MESSAGE` tiene que quedar por debajo del `maxReceiveCount` de la cola. Hoy son 3 y 10.
- Con los valores por defecto, durante una pausa larga cada mensaje del proveedor se retiene dos
  veces antes de quedar pospuesto, así que la cola de ese proveedor se vacía despacio. Importa por el
  límite de ADR 0009; se corrige con `MAX_HOLDS_PER_MESSAGE=1`.

## Alternativas consideradas

- **Visibility timeout como backoff.** Lo más simple con SQS. Bloquea al proveedor entero durante la
  espera de un solo registro y gasta receives. Descartada.
- **Cola estándar de demora y reinyección a la FIFO.** Funciona hasta 15 minutos de demora y suma
  una cola y un consumidor. La ejecución ya guarda `nextAttemptAt`; no hace falta.
- **Un schedule de un solo uso por retry en EventBridge Scheduler.** Preciso al minuto, pero agrega
  un servicio en el camino de datos y otra fuente de entregas duplicadas.
- **Dormir dentro del worker con el lease tomado.** Bloquea al proveedor y ocupa un worker.
- **Usar `maxReceiveCount` como política de retries.** Sin backoff, sin distinguir errores y con el
  resultado enterrado en la DLQ.
