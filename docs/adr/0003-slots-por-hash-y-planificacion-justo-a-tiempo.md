# 0003. Reparto en 1.440 slots por hash y planificación justo a tiempo

- Estado: aceptado (2026-11-30)

## Contexto

El enunciado pide una consulta diaria por registro, "distribuidas a lo largo del día", sobre una
tabla de 1M de filas que escala y que no es nuestra. Hay que decidir **cuándo** le toca a cada
registro y **quién** lo dispara, sin cargar la tabla en memoria y sin que una falla del planner deje
un hueco.

Dos hechos de SQS FIFO condicionan la respuesta (ADR 0009): no hay demora por mensaje, y la cola
solo mira los primeros 120.000 mensajes para decidir qué message groups puede entregar. Una cola con
el día entero adentro no reparte nada y, además, se puede trabar.

## Decisión

- El día operativo se divide en **1.440 slots**. Cada registro tiene un **slot base** fijo,
  `hash(id) mod 1440`.
- En Postgres el slot base **no es una columna**: es un índice por expresión sobre la tabla de
  origen, `((hashtext(id::text) & 2147483647) % 1440, id)`, creado con `CONCURRENTLY`. A la tabla no
  se le agregan columnas, y la consulta de un slot es una lectura de índice paginada por clave.
- **Rotación por fecha.** El slot que un registro ocupa en una fecha es
  `(slot base + rotación) mod 1440`, con `rotación = (díaDesdeEpoch × 889) mod 1440`. Al catálogo se
  le pide el slot base `(slot del día − rotación) mod 1440`, así que el índice no cambia. 889 es
  coprimo con 1440, de modo que cada registro pasa por los 1.440 slots en 1.440 días. Con un
  proveedor que recibe más de lo que atiende, lo que vence al cierre es lo que quedó para el final
  del día. Con el slot fijo serían siempre los mismos registros; rotando, la pérdida se reparte.
- **Ventana de planificación de 23 horas** (`PLANNING_WINDOW_MINUTES = 1380`). Cada slot dura 57,5
  s: el slot `s` vence a los `s × 57,5 s` del inicio del día operativo y el último, el 1439, a las
  22:59:02,5. En la última hora no vence ningún slot nuevo; queda para el atraso y los retries. Sin
  ella, lo encolado en el último minuto vence casi entero, y cualquier retry de la tarde también.
- **Planificación justo a tiempo.** En cada tick, `PlanDueSlots` encola los registros de los slots
  que van desde la marca de avance del planner guardada hasta el último slot vencido.
- **Marca de avance con cursor.** La marca de avance del planner es `{ lastPlannedSlot, cursor }`:
  el último slot que terminó de encolar y el último `id` encolado del slot siguiente. Avanza después de cada página, con un
  conditional write contra la marca leída. Si una corrida agota su presupuesto a mitad de un
  slot, la siguiente sigue desde ese `id` en lugar de repetir el slot entero. La migración 2
  (`planner-slot-cursor`) agrega la columna `slot_cursor` a `planner_state`.
- **Límite de slots por corrida** (`MAX_SLOTS_PER_RUN = 10`). Una corrida que llega al límite
  termina con motivo `run_limit` y la siguiente sigue desde la marca; no se saltea ningún
  slot. Con 1M de registros una corrida encola como mucho unos 6.940 mensajes. Con un tick por
  minuto, un planner que arranca a las 14:00 sin marca se pone al día en unos 98 minutos, en
  lugar de encolar unos 610.000 mensajes de golpe, que llenarían la ventana de 120.000 de SQS FIFO y
  llegarían en ráfaga a la API interna. La métrica `planning.lag_slots` sigue informando la
  distancia real al slot vencido. El límite deja de aplicarse cuando termina la ventana de
  planificación: en la última hora ya no vence ningún slot nuevo y lo que no se planifique antes del
  cierre queda sin consultar ese día. Tampoco se aplica a `plan --through-end-of-day`, que es solo
  para demos.
- Si dos planners corren a la vez, uno pierde la condición y termina sin error. Si el planner estuvo
  caído, al volver retoma desde la marca.
- Cada corrida tiene un presupuesto de tiempo (`PLANNER_MAX_RUN_MS`); lo que no entra sigue en el
  tick siguiente.
- Las filas que no forman un registro válido se saltean y se cuentan. Una fila mala no frena el
  resto del día.

## Consecuencias

Medido en local con 1.000.000 de filas y 50 proveedores con distribución Zipf 1,1 (Postgres 17 en
Docker; no es una medición en AWS):

| Medida                                      | Valor                               |
| ------------------------------------------- | ----------------------------------- |
| Registros por slot                          | 616 a 777, media 694, desvío 26     |
| Registros por slot del proveedor más grande | 137 a 227, media 181                |
| Lectura de una página de 500 de un slot     | 3 ms                                |
| Tamaño del índice de slots                  | 43 MB                               |
| Planner, envío secuencial a ElasticMQ       | 58.433 mensajes en 50 s (≈ 1.170/s) |

- La carga es pareja: 11,6 llamadas por segundo en promedio a lo largo del día, 12,1 dentro de la
  ventana de 23 horas, sin picos de arranque.
- El hash no depende del proveedor, así que los registros de cada proveedor también quedan
  repartidos en todo el día. La rotación suma el mismo desplazamiento a todos los registros y no
  cambia ese reparto.
- **La consulta de un registro ya no sale cada 24 horas exactas.** De un día al siguiente, el slot
  de un registro avanza 889 slots o retrocede 551. La distancia entre dos consultas del mismo
  registro es de unas 38,2 horas o de unas 15,2 horas, y en promedio, a lo largo del ciclo, 24
  horas. Un registro nunca cae en una cola de hasta 551 slots dos días seguidos. Para una consulta
  diaria se acepta a cambio de no castigar siempre a los mismos registros.
- La cola se mantiene corta. En régimen solo contiene lo que los proveedores todavía no alcanzaron a
  procesar.
- El planner manda hasta 8 batches de `SendMessageBatch` a la vez (`SQS_SEND_CONCURRENCY`, una
  constante del adapter). Nada depende del orden entre batches: el orden que importa es el del
  message group, y los mensajes de un slot no tienen orden entre sí. La medición de la tabla es del
  envío secuencial anterior; el envío en paralelo no se volvió a medir, ni contra ElasticMQ ni
  contra SQS real.
- Un minuto de trabajo del planner son unos 0,6 s con el envío secuencial, así que queda margen para
  varias decenas de veces el volumen actual.
- **Hace falta crear un índice en la base de origen.** Es la única intervención sobre un recurso
  ajeno y hay que acordarla. Si no se pudiera, las salidas son una réplica de lectura o una copia
  propia del catálogo; el port `QueryCatalog` no cambia.
- El planner da por hecho todo slot vencido, tenga o no registros. Un registro que se da de alta en
  un slot que ya pasó no corre ese día; el reconciler lo informa como "planificado sin procesar"
  (ADR 0007).
- Los slots sin planificar de un día anterior no se recuperan (ADR 0007).

## Alternativas consideradas

- **Encolar todo al empezar el día.** No reparte: los proveedores chicos terminan en minutos y los
  grandes arrastran una cola de cientos de miles de mensajes, por encima de la ventana de 120.000
  que SQS FIFO examina. Descartada.
- **Demora por mensaje (`DelaySeconds`).** FIFO no la admite por mensaje, y el máximo son 15
  minutos.
- **Un schedule por registro en EventBridge Scheduler.** La cuota por región es de 10 millones y el
  precio es bajo, pero habría que mantener 1M de schedules sincronizados con cada alta, baja y
  cambio de la tabla. Descartada.
- **Step Functions, con un flujo hijo serial por proveedor.** Un Distributed Map por proveedor, o un
  flujo hijo por proveedor que recorre sus registros de a uno, sí daría exclusión: el hijo no
  empieza una llamada hasta terminar la anterior. Lo que lo descarta es el costo y la duración:
  - un hijo que corre todo el día tiene que ser Standard, porque un flujo Express dura como mucho 5
    minutos;
  - Standard cobra US$ 0,000025 por transición de estado en us-east-1 (US$ 25 por millón). Con una
    estimación de 4 transiciones por registro (invocar, evaluar el resultado, esperar o guardar,
    avanzar), 1M de registros por día son unos 120 millones de transiciones al mes, cerca de US$
    3.000 mensuales solo en orquestación;
  - el backoff, la pausa por proveedor y el cierre del día quedarían escritos en la definición de
    estados, que no se puede probar con el simulador ni con tests de propiedades (ADR 0001).

  Descartada.

- **Columna `slot` en la tabla de origen.** Más simple de consultar; modifica un esquema ajeno.
- **Rangos de `id`.** Los ids no están repartidos de forma pareja y las bajas dejan huecos.
- **Slot al azar cada día.** Un registro podría consultarse a las 23:59 y otra vez a las 00:01. La
  rotación con paso fijo reparte la pérdida igual y mantiene la distancia entre dos consultas entre
  15,2 y 38,2 horas.
- **Slot fijo, sin rotación.** Es lo que había antes. En un proveedor saturado vencen siempre los
  mismos registros, los de la cola de la tarde.
