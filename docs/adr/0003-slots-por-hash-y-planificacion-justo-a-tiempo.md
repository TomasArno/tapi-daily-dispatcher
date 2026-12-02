# 0003 — Reparto en 1.440 slots por hash y planificación justo a tiempo

- Estado: aceptado (2026-11-30)

## Contexto

El enunciado pide una consulta diaria por registro, "distribuidas a lo largo del día", sobre una
tabla de 1M de filas que escala y que no es nuestra. Hay que decidir **cuándo** le toca a cada
registro y **quién** lo dispara, sin cargar la tabla en memoria y sin que una falla del
planificador deje un hueco.

Dos hechos de SQS FIFO condicionan la respuesta (ADR 0009): no hay demora por mensaje, y la cola
solo mira los primeros 120.000 mensajes para decidir qué grupos puede entregar. Una cola con el
día entero adentro no reparte nada y, además, se puede trabar.

## Decisión

- El día operativo se divide en **1.440 slots de un minuto**. Cada registro pertenece a un slot
  fijo: `hash(id) mod 1440`.
- En Postgres el slot **no es una columna**: es un índice por expresión sobre la tabla de
  origen, `((hashtext(id::text) & 2147483647) % 1440, id)`, creado con `CONCURRENTLY`. A la tabla
  no se le agregan columnas, y la consulta de un slot es una lectura de índice paginada por clave.
- **Planificación justo a tiempo.** En cada tick, `PlanDueSlots` encola los registros de los
  slots que van desde la última marca guardada hasta el minuto actual, y avanza la marca con una
  escritura condicional (`lastPlannedSlot == slot − 1`).
- Si dos planificadores corren a la vez, uno pierde la condición y termina sin error. Si el
  planificador estuvo caído, al volver retoma desde la marca.
- Cada corrida tiene un presupuesto de tiempo (`PLANNER_MAX_RUN_MS`); lo que no entra sigue en
  el tick siguiente.
- Las filas que no forman un registro válido se saltean y se cuentan. Una fila mala no frena el
  resto del día.

## Consecuencias

Medido en local con 1.000.000 de filas y 50 proveedores con distribución Zipf 1,1 (Postgres 17
en Docker; no es una medición en AWS):

| Medida                                      | Valor                               |
| ------------------------------------------- | ----------------------------------- |
| Registros por slot                          | 616 a 777, media 694, desvío 26     |
| Registros por slot del proveedor más grande | 137 a 227, media 181                |
| Lectura de una página de 500 de un slot     | 3 ms                                |
| Tamaño del índice de slots                  | 43 MB                               |
| Planificador, envío secuencial a ElasticMQ  | 58.433 mensajes en 50 s (≈ 1.170/s) |

- La carga es pareja: 11,6 llamadas por segundo en promedio, sin picos de arranque.
- El slot es estable: un registro se consulta todos los días a la misma hora, con 24 horas
  entre una consulta y la siguiente. El hash no depende del proveedor, así que los registros de
  cada proveedor también quedan repartidos en todo el día.
- La cola se mantiene corta. En régimen solo contiene lo que los proveedores todavía no
  alcanzaron a procesar.
- Un minuto de trabajo del planificador son unos 0,6 s. El envío secuencial deja margen para
  varias decenas de veces el volumen actual antes de tener que paralelizar. Contra SQS real no
  está medido.
- **Hace falta crear un índice en la base de origen.** Es la única intervención sobre un recurso
  ajeno y hay que acordarla. Si no se pudiera, las salidas son una réplica de lectura o una copia
  propia del catálogo; el puerto `QueryCatalog` no cambia.
- El planificador marca como hecho todo slot hasta "ahora", tenga o no registros. Un registro
  que aparece en un slot que ya pasó no corre ese día; la conciliación lo informa como faltante.
- Los slots sin planificar de un día anterior no se recuperan (ADR 0007).

## Alternativas consideradas

- **Encolar todo al empezar el día.** No reparte: los proveedores chicos terminan en minutos y
  los grandes arrastran una cola de cientos de miles de mensajes, por encima de la ventana de
  120.000 que SQS FIFO examina. Descartada.
- **Demora por mensaje (`DelaySeconds`).** FIFO no la admite por mensaje, y el máximo son 15
  minutos.
- **Un schedule por registro en EventBridge Scheduler.** La cuota por región es de 10 millones y
  el precio es bajo, pero habría que mantener 1M de schedules sincronizados con cada alta, baja
  y cambio de la tabla. Descartada.
- **Step Functions con Distributed Map sobre la tabla.** Reparte con hasta 10.000 ejecuciones
  hijas en paralelo, pero no sabe de proveedores: la exclusión habría que construirla igual, y
  cada registro cuesta varias transiciones de estado a US$ 25 por millón. Descartada.
- **Columna `slot` en la tabla de origen.** Más simple de consultar; modifica un esquema ajeno.
- **Rangos de `id`.** Los ids no están repartidos de forma pareja y las bajas dejan huecos.
- **Slot al azar cada día.** Un registro podría consultarse a las 23:59 y otra vez a las 00:01.
  El slot estable da frescura predecible.
