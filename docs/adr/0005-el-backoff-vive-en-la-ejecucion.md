# 0005 — El backoff vive en la ejecución; una bomba reencola los reintentos

- Estado: aceptado (2026-11-30)

## Contexto

Un reintento tiene que esperar (backoff exponencial con jitter). En una cola FIFO eso choca con
tres hechos del servicio:

- SQS FIFO **no admite demora por mensaje**; solo una demora a nivel de cola.
- Dejar el mensaje invisible para que "espere" bloquea a **todo su grupo**: un registro que
  falló frenaría a los demás registros del mismo proveedor durante su espera.
- Cada vez que un mensaje vuelve a recibirse suma al contador que lo manda a la cola de
  descartados.

Hay dos esperas distintas que no conviene mezclar: la de **un registro** que falló (los demás
pueden seguir) y la de **un proveedor** que no está disponible (nadie debe seguir).

## Decisión

- **Espera de un registro: en el almacén.** El intento fallido deja la ejecución en
  `retry_scheduled` con `nextAttemptAt` y el mensaje se confirma. El grupo queda libre.
- **`PumpDueRetries`**, en cada tick del planificador, lista las ejecuciones vencidas, encola el
  intento siguiente y **después** marca `retryEnqueuedAt`. Si el proceso muere en el medio, el
  reintento se duplica; nunca se pierde.
- La clave de deduplicación de un reenvío incluye `nextAttemptAt`. Un intento estacionado vuelve
  a la cola con el mismo número de intento y, sin ese sufijo, la ventana de 5 minutos lo
  descartaría.
- Demora: _full jitter_ sobre `base × 2^(intento−1)`, con piso y techo. Nunca antes de que
  termine la pausa del proveedor. Acotada por `maxAttempts` y por el vencimiento del día.
- **Espera de un proveedor: en la cola.** Si el proveedor está pausado o su lease está tomado,
  el worker responde `hold` (cambia la visibilidad) y todo el grupo espera.
- Un mensaje se retiene mientras su contador de recepciones sea menor que
  `MAX_HOLDS_PER_MESSAGE` (con 3, dos retenciones). En la recepción siguiente la ejecución se
  **estaciona** (`park`): queda `retry_scheduled` hasta el fin de la pausa, sin consumir un
  intento, y el mensaje se confirma. Así una pausa larga no manda mensajes a descartados.

## Consecuencias

- La precisión de un reintento es la del tick del planificador: 15 s como proceso, 1 minuto con
  EventBridge Scheduler. Con demoras mínimas de 5 s y base de 30 s es aceptable.
- Los reintentos pierden el orden relativo dentro del proveedor. No importa: los registros son
  independientes entre sí.
- La tabla de ejecuciones necesita un índice parcial sobre los reintentos pendientes, y hay una
  consulta más por tick.
- `MAX_HOLDS_PER_MESSAGE` tiene que quedar por debajo del `maxReceiveCount` de la cola. Hoy son
  3 y 10.
- Con los valores por defecto, durante una pausa larga cada mensaje del proveedor se retiene dos
  veces antes de estacionarse, así que la cola de ese proveedor se vacía despacio. Importa por
  el límite de ADR 0009; se corrige con `MAX_HOLDS_PER_MESSAGE=1`.

## Alternativas consideradas

- **Visibilidad como backoff.** Lo más simple con SQS. Bloquea al proveedor entero durante la
  espera de un solo registro y gasta recepciones. Descartada.
- **Cola estándar de demora y reinyección a la FIFO.** Funciona hasta 15 minutos de demora y
  suma una cola y un consumidor. La ejecución ya guarda `nextAttemptAt`; no hace falta.
- **Un schedule de un solo uso por reintento en EventBridge Scheduler.** Preciso al minuto, pero
  agrega un servicio en el camino de datos y otra fuente de entregas duplicadas.
- **Dormir dentro del worker con el lease tomado.** Bloquea al proveedor y ocupa un worker.
- **Usar `maxReceiveCount` como política de reintentos.** Sin backoff, sin distinguir errores y
  con el resultado enterrado en la cola de descartados.
