# 0011 — Estado en PostgreSQL gestionado; respuestas grandes en S3

- Estado: propuesto (2026-12-01)

## Contexto

El sistema guarda cinco cosas: ejecuciones (con su resultado), leases, salud de proveedores, la
marca del planificador y las respuestas que no entran en línea. Los puertos son cinco y hoy
tienen adaptadores de Postgres que pasan sus suites de contrato; la especificación nombraba
DynamoDB + S3 como candidato sin decidir.

Lo que se le pide al almacén:

- **Escrituras condicionales atómicas**: guardar solo sobre la versión leída, tomar un lease
  solo si está libre o vencido.
- Tres consultas secundarias: reintentos vencidos, intentos trabados, abiertas de un día.
- Un resumen por estado y por proveedor para la conciliación.
- Unas 5 escrituras y 3 lecturas por consulta: **58 escrituras y 35 lecturas por segundo** con
  1M de consultas por día.

Medido en local: 999.000 ejecuciones con una respuesta de 1 KB cada una ocupan **1,63 GB**
(68 MB de índices). El tamaño real de las respuestas no se conoce.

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

- **RDS para PostgreSQL, Multi-AZ**, con el esquema `dispatcher` que ya existe. Instancia
  inicial db.t4g.medium (≈ US$ 94 al mes en us-east-1), a confirmar con una prueba de carga.
- **Respuestas grandes en S3**, con la referencia guardada en la ejecución. Falta escribir ese
  adaptador de `PayloadStore`; el actual usa una tabla de Postgres.
- **Retención:** particionar `executions` por fecha operativa y borrar o archivar particiones
  viejas. No está construido. El plazo depende de una respuesta del negocio.
- El catálogo se sigue leyendo de donde esté la tabla de origen; no se copia.

## Consecuencias

- Todo lo que se afirma del sistema está probado sobre este motor: las suites de contrato, la
  prueba de punta a punta y la demo corren contra Postgres.
- La conciliación es SQL: un `GROUP BY` y una búsqueda por lotes de ids.
- Cada lease se inserta y se borra una vez por consulta (o se pisa, si estaba vencido). Son
  pocas filas (una por proveedor) muy calientes; el autovacuum tiene que estar a la altura.
- **Hay un punto único de falla lógico.** Durante un failover Multi-AZ no se puede tomar un
  lease. El sistema falla cerrado: no llama, los mensajes se reentregan y el día pierde ese
  rato. No se rompe ningún invariante.
- Con 1,6 GB por día, 30 días son unos 50 GB. Sin retención la tabla crece sin techo; es lo
  primero a resolver antes de producción.
- Escala vertical. 58 escrituras por segundo es poco; a 100 veces el volumen (5.800 por segundo)
  ya es una base grande, y ahí conviene revisar esta decisión.
- Los workers en Fargate usan un pool de conexiones; no hace falta RDS Proxy (ADR 0010).

## Condiciones de aceptación

Esta decisión pasa a "aceptado" cuando se cumplan las cuatro:

1. Las suites de contrato de los cinco puertos de estado pasan contra RDS.
2. Una prueba de carga a 1.000.000 de consultas por día mantiene la instancia elegida por debajo
   del 60 % de CPU y sin esperas de bloqueo sobre `provider_leases`.
3. Un failover Multi-AZ forzado durante la carga no rompe ningún invariante y los mensajes
   afectados se recuperan sin intervención.
4. El negocio fija el plazo de retención y el particionado por fecha de `executions` está
   construido y probado.

## Alternativas consideradas

- **DynamoDB + S3.** Sin instancias, sin failover que esperar, sin conexiones, retención con TTL
  y escritura condicional nativa. A cambio: adaptadores nuevos para cinco puertos, índices
  secundarios para las tres consultas, el resumen de la conciliación deja de ser un `GROUP BY`,
  y los ítems tienen un máximo de 400 KB. No es más barata con carga constante: unas 6 unidades
  de escritura por consulta son 180 millones al mes, **≈ US$ 113** en us-east-1 más lecturas,
  contra US$ 94 de la instancia. Lo que se gana es operación, no costo. **La elegiría si** el
  equipo es _serverless_ de punta a punta, si los workers fueran a Lambda, o si N crece dos
  órdenes de magnitud. Los puertos y las suites de contrato acotan ese cambio a los adaptadores.
- **Aurora PostgreSQL Serverless v2.** Mismo código. Conviene con carga variable; esta es
  constante por diseño, así que la capacidad elástica se paga sin usarse.
- **Redis para los leases.** Más rápido de lo necesario, y un servicio más cuya caída también
  detiene las llamadas.
- **Guardar los resultados solo en S3.** Un objeto por consulta son 30 millones de escrituras al
  mes y ninguna consulta por estado.
