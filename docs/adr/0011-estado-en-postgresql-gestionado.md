# 0011. Estado en PostgreSQL gestionado; respuestas grandes en S3

- Estado: propuesto (2026-12-01)

## Contexto

El sistema guarda cinco cosas: ejecuciones (con su resultado), leases, la salud del proveedor (pausas, cooldown y circuit breaker), la marca de avance del
planner (el último slot que terminó de encolar) y las respuestas que no entran en línea. Los ports son cinco y hoy tienen adapters de Postgres
que pasan sus contract tests; la especificación nombraba DynamoDB + S3 como candidato sin decidir.

Lo que se le pide a la base:

- **Conditional writes atómicos**: guardar solo sobre la versión leída, tomar un lease solo si está
  libre o vencido.
- Tres consultas secundarias: retries vencidos, intentos que quedaron abiertos, abiertas de un día.
- Un resumen por estado y por proveedor para la conciliación.
- Unas 5 escrituras y 3 lecturas por consulta: **58 escrituras y 35 lecturas por segundo** con 1M de
  consultas por día.

Medido en local: 999.000 ejecuciones con una respuesta de 1 KB cada una ocupan **1,63 GB** (68 MB de
índices). El tamaño real de las respuestas no se conoce.

Precios verificados el 2026-12-01 (us-east-1 / sa-east-1):

| Recurso                               | Precio                        |
| ------------------------------------- | ----------------------------- |
| RDS PostgreSQL db.t4g.medium Multi-AZ | US$ 0,129 / 0,275 por hora    |
| RDS PostgreSQL db.m7g.large Multi-AZ  | US$ 0,337 / 0,442 por hora    |
| Almacenamiento gp3 (Single-AZ)        | US$ 0,115 / 0,219 por GB-mes  |
| Aurora Serverless v2                  | US$ 0,12 / 0,25 por ACU-hora  |
| DynamoDB bajo demanda, escritura      | US$ 0,625 / 0,9375 por millón |
| DynamoDB bajo demanda, lectura        | US$ 0,125 / 0,1875 por millón |
| S3 Standard                           | US$ 0,023 / 0,0405 por GB-mes |

## Decisión

- **RDS para PostgreSQL, Multi-AZ**, con el esquema `dispatcher` que ya existe. Instancia inicial
  db.t4g.medium (≈ US$ 94 al mes en us-east-1), a confirmar con un load test.
- **Respuestas grandes en S3**, con la referencia guardada en la ejecución. Falta escribir ese
  adapter de `PayloadStore`; el actual usa una tabla de Postgres.
- **Retención por particiones** (diseño, no construido; detalle abajo). El plazo depende de una
  respuesta del negocio; la propuesta es 30 días.
- **Sin RDS Proxy.** El total de conexiones es chico y conocido (ADR 0010).
- El catálogo se sigue leyendo de donde esté la tabla de origen; no se copia.

### Particionado y retención (diseño, no construido)

- `executions` pasa a `PARTITION BY RANGE (business_date)`, con una partición por día. La clave
  primaria ya empieza por `business_date`, así que no cambia; los índices parciales (retries
  pendientes, trabados, abiertas) se crean en cada partición.
- Una tarea diaria (un paso de la conciliación, o una migración programada) crea las particiones de
  los próximos 7 días. Si faltara la de hoy, el `INSERT` falla y el mensaje se reentrega: se nota en
  la alarma de fallas al procesar, sin perder nada.
- Retención: la misma tarea separa (`DETACH PARTITION ... CONCURRENTLY`) y borra las particiones más
  viejas que el plazo. Borrar una partición es instantáneo y no deja filas muertas, a diferencia de
  un `DELETE` de 1M de filas por día. Si hace falta archivo, la partición se exporta a S3 antes de
  borrarla.
- `payloads` sigue la misma regla, o una regla de ciclo de vida del bucket cuando pase a S3.

### Autovacuum

- `provider_leases` y `provider_health` son pocas filas (una por proveedor) que se escriben en cada
  llamada, unas 12 veces por segundo entre todas con 1M por día. Con el umbral por defecto (20 % de
  la tabla) el autovacuum casi nunca corre sobre tablas tan chicas y se llenan de versiones muertas.
  Van con `autovacuum_vacuum_scale_factor = 0` y un umbral fijo de unos cientos de filas.
- En `executions` cada fila se actualiza tres o cuatro veces en el día. Solo la partición del día
  recibe escrituras, así que se ajusta un factor bajo (por ejemplo 0,02) para esa tabla; las
  particiones de días cerrados quedan quietas.
- Los valores son puntos de partida para el load test de la etapa 5 del plan.

### Qué se rompe primero al escalar

Estimaciones lineales a partir de las mediciones de 1M en local:

| Volumen | Planner                                                                                                                     | Conciliación                                                                           | Escrituras en la base                                                        |
| ------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 10M     | ≈ 6 s de envío secuencial por minuto: entra                                                                                 | ≈ 2 minutos: entra en Lambda                                                           | 580 por segundo y 16 GB por día: instancia mediana, particionado obligatorio |
| 100M    | ≈ 60 s por minuto en secuencial: no entra. El envío ya sale en hasta 8 batches a la vez, sin medir; SQS de alto rendimiento | ≈ 18 minutos de un máximo de 30 en Lambda (1.800 s): task de ECS o contadores por slot | 5.800 por segundo y 163 GB por día: se revisa esta decisión                  |

## Consecuencias

- Todo lo que se afirma del sistema está probado sobre este motor: los contract tests, el test e2e y
  la demo corren contra Postgres.
- La conciliación es SQL: un `GROUP BY` y una búsqueda por batches de ids.
- Cada lease se inserta y se borra una vez por consulta (o se pisa, si estaba vencido). Son pocas
  filas (una por proveedor) muy calientes; el autovacuum va ajustado por tabla (arriba).
- **Hay un punto único de falla lógico.** Durante un failover Multi-AZ no se puede tomar un lease.
  El sistema falla cerrado: no llama, los mensajes se reentregan y el día pierde ese rato. No se
  rompe ningún invariante.
- Con 1,6 GB por día, 30 días son unos 50 GB. Sin retención la tabla crece sin techo; es lo primero
  a resolver antes de producción.
- Escala vertical. 58 escrituras por segundo es poco; a 100 veces el volumen (5.800 por segundo) ya
  es una base grande, y ahí conviene revisar esta decisión.

## Condiciones de aceptación

Esta decisión pasa a "aceptado" cuando se cumplan las cuatro:

1. Los contract tests de los cinco ports de estado pasan contra RDS.
2. Un load test a 1.000.000 de consultas por día mantiene la instancia elegida por debajo del 60 %
   de CPU y sin esperas de bloqueo sobre `provider_leases`.
3. Un failover Multi-AZ forzado durante la carga no rompe ningún invariante y los mensajes afectados
   se recuperan sin intervención.
4. El negocio fija el plazo de retención y el particionado por fecha de `executions` está construido
   y probado.

## Alternativas consideradas

- **DynamoDB + S3.** Sin instancias, sin failover que esperar, sin conexiones, retención con TTL y
  conditional writes nativos. A cambio: adapters nuevos para cinco ports, índices secundarios para
  las tres consultas, el resumen de la conciliación deja de ser un `GROUP BY`, y los ítems tienen un
  máximo de 400 KB. No es más barata con carga constante: unas 6 unidades de escritura por consulta
  son 180 millones al mes, **≈ US$ 113** en us-east-1 más lecturas, contra US$ 94 de la instancia.
  Lo que se gana es operación, no costo. **La elegiría si** el equipo es _serverless_ de punta a
  punta, si los workers fueran a Lambda, o si N crece dos órdenes de magnitud. Los ports y los
  contract tests acotan ese cambio a los adapters.
- **Aurora PostgreSQL Serverless v2.** Mismo código. Conviene con carga variable; esta es constante
  por diseño, así que la capacidad elástica se paga sin usarse.
- **Redis para los leases.** Más rápido de lo necesario, y un servicio más cuya caída también
  detiene las llamadas.
- **Guardar los resultados solo en S3.** Un objeto por consulta son 30 millones de escrituras al mes
  y ninguna consulta por estado.
