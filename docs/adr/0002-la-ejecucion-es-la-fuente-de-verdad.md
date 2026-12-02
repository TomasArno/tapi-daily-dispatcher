# 0002. La ejecución es la fuente de verdad; entrega at-least-once con operaciones idempotentes

- Estado: aceptado (2026-11-30)

## Contexto

"Una consulta diaria por registro" necesita una definición que sobreviva a las fallas reales:

- SQS y EventBridge Scheduler entregan **at-least-once**: un mensaje o un tick puede llegar dos
  veces o tarde.
- Un worker puede morir después de llamar a la API y antes de guardar el resultado. No existe forma
  de hacer atómicas una llamada HTTP y una escritura en base.
- Si el planner escribiera en la base y en la cola, una de las dos escrituras podría quedar hecha
  sin la otra.

"Exactamente una llamada" no se puede garantizar. Hay que elegir qué sí.

## Decisión

- La unidad es la **ejecución**: la consulta de un registro en una fecha operativa. Su identidad es
  `(recordId, businessDate)` y es la clave primaria en la base. No puede haber dos.
- La ejecución es un aggregate con máquina de estados. Solo cambia por sus métodos, un estado
  terminal no se reabre, y se guarda **solo sobre la versión que se leyó** (optimistic locking sobre
  `version`). Un guardado viejo devuelve `stale` como valor, no como excepción.
- El mensaje de la cola no es estado: es un permiso para empezar el intento número `attempt`. Un
  mensaje cuyo intento no es el siguiente se descarta. Una ejecución terminal responde `ack`.
- **El planner no crea ejecuciones.** Solo encola. La ejecución nace cuando un worker empieza el
  intento 1. Así no existe la escritura doble cola + base.
- Donde hay dos pasos, el orden se elige para que la falla **duplique y no pierda**: el planner, al
  reencolar un reintento vencido, encola primero y marca después.
- La API recibe `Idempotency-Key = executionId` en todos los intentos.

Lo que se garantiza: como mucho **un resultado terminal** por registro y día (I2), y que procesar
dos veces cualquier mensaje o tick no cambia ese resultado (I6).

Lo que no se garantiza: que la API reciba una sola llamada. Si el worker muere entre la llamada y el
guardado, el intento se cierra como `interrupted` y se repite.

## Consecuencias

- La garantía descansa en un supuesto que hay que confirmar con los dueños de la API: que repetir
  una consulta es inocuo, o que la API respeta `Idempotency-Key`. Si no fuera así, habría que
  invertir la elección (ver alternativas).
- Los duplicados cuestan una lectura y un `ack`; no hace falta una tabla de mensajes procesados.
- La cola se puede vaciar o perder sin corromper nada: lo que falte lo informa el reconciler (ADR
  0007).
- Entre el intento iniciado y su resultado hay una ventana donde la ejecución figura `in_progress`
  sin que nadie la esté trabajando. La cubren la redelivery del mensaje y, si el mensaje terminó en
  la dead-letter queue (DLQ), `RecoverStuckExecutions`, que cierra los intentos que quedaron abiertos.

## Alternativas consideradas

- **"Como mucho una vez": hacer ack del mensaje antes de llamar.** Nunca repite una llamada, pero
  una caída entre el `ack` y la llamada pierde la consulta en silencio. Para una consulta repetible
  es la elección equivocada; sería la correcta si la llamada tuviera efectos.
- **Outbox: el planner inserta 1M de ejecuciones `pending` y un relevo las publica.** Resuelve la
  escritura doble con una transacción, a cambio de 1M de inserciones por día antes de hacer nada y
  de un proceso más. La conciliación contra el catálogo da la misma red de seguridad sin ese costo.
  Descartada.
- **Confiar en la dedup de SQS FIFO como "exactamente una vez".** Solo cubre reenvíos dentro de 5
  minutos y no dice nada de redeliveries por visibility timeout vencido. Se usa como optimización,
  no como garantía.
- **Tabla de mensajes procesados.** Duplica lo que la versión de la ejecución ya dice.
