# Despachador diario de consultas: documento de diseño

Este documento responde a los cuatro criterios del desafío: diagrama de arquitectura,
justificación de las decisiones, ciclo de vida de desarrollo y plan de desarrollo. El detalle
exacto del comportamiento está en la [especificación](especificacion.md), las decisiones una por
una en los [ADR](adr/README.md) y las reglas del repositorio en
[reglas-de-arquitectura.md](reglas-de-arquitectura.md).

**Estado.** La lógica completa está construida y probada, y corre en Docker con Postgres y un
emulador de SQS. La parte de AWS (secciones 5 y 11) es una propuesta: no hay infraestructura
desplegada y nada corrió todavía contra servicios reales. Cada afirmación de este documento que
se puede comprobar dice cómo, en la sección 15.

## 1. Resumen

Una tabla existente tiene 1.000.000 de registros `(id, proveedor, endpoint, body)`. Hay que hacer
una consulta por registro por día a una API interna, repartidas en el día, guardar el resultado,
distinguir errores reintentables y **no llamar nunca dos veces a la vez al mismo proveedor**.

Ese último requisito es el que define el diseño. Cada proveedor es un único carril, y de ahí
sale el techo del sistema, que no depende de ningún servicio:

```
registros de un proveedor × latencia de la API ≤ 86.400 s por día
```

| Requisito del enunciado            | Cómo se resuelve                                                                                                 | Dónde se prueba                                                           |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Una consulta diaria, repartida     | 1.440 slots de un minuto; cada registro tiene un slot fijo por hash; un planificador encola el slot del minuto   | Medido con 1M de filas: 616 a 777 registros por slot                      |
| Guardar el resultado               | Una **ejecución** por registro y día, con máquina de estados y un único resultado terminal                       | Tests de propiedades sobre la máquina de estados                          |
| Errores reintentables y no         | Una función pura clasifica cada resultado por clase y por **alcance** (registro o proveedor); backoff con jitter | Un test por fila de la tabla                                              |
| Sin concurrencia por proveedor     | Dos barreras: grupo FIFO por proveedor y un _lease_ con vencimiento                                              | Simulador con fallas inyectadas; la API simulada cuenta llamadas en vuelo |
| 1M de registros que escala N veces | Lecturas paginadas por clave, cola siempre corta, calculadora de factibilidad por proveedor                      | `pnpm feasibility`; mediciones de la sección 10                           |

Tres cosas de este diseño que no son la respuesta habitual:

1. **Los errores tienen alcance.** Un `429` o un `401` no hablan del registro sino del proveedor:
   pausan al proveedor en lugar de gastar los intentos de cada registro.
2. **El grupo FIFO solo no alcanza** para garantizar la exclusión. Se rompe cuando vence la
   visibilidad de un mensaje o cuando la API sigue trabajando después de un timeout. Por eso hay
   una segunda barrera y un enfriamiento.
3. **La corrección se verifica con un simulador determinista**, no solo con tests de ejemplo.
   Encontró dos errores reales que la batería de tests unitarios dejaba pasar.

## 2. Requisitos

### Funcionales

| #   | Requisito                                                                                              |
| --- | ------------------------------------------------------------------------------------------------------ |
| F1  | Por cada registro y cada día operativo, como mucho una consulta con resultado terminal.                |
| F2  | Las consultas se reparten de forma pareja en las 24 horas.                                             |
| F3  | El resultado de cada consulta queda guardado y se puede consultar por registro y fecha.                |
| F4  | Un error reintentable se reintenta con espera creciente; uno no reintentable se registra y termina.    |
| F5  | Nunca hay dos llamadas en vuelo al mismo proveedor.                                                    |
| F6  | Al cierre del día se sabe cuántos registros terminaron, fallaron, vencieron o faltaron, por proveedor. |

### No funcionales

| Atributo       | Objetivo                                                                                                  |
| -------------- | --------------------------------------------------------------------------------------------------------- |
| Volumen        | 1.000.000 de consultas por día: 11,6 por segundo en promedio, 694 por minuto.                             |
| Escala         | N veces más registros sin rediseñar; el primer límite debe ser el requisito F5, no una pieza del sistema. |
| Corrección     | F5 es un invariante, no un "mejor esfuerzo". Prevalece sobre terminar el día.                             |
| Entrega        | Al menos una vez, con operaciones idempotentes. Nada se pierde sin que quede informado.                   |
| Disponibilidad | Una caída de cualquier pieza detiene llamadas, pero no rompe invariantes ni corrompe estado.              |
| Operación      | Un proveedor con problemas no afecta a los demás. Se puede pausar un proveedor a mano.                    |
| Seguridad      | El `body` y la respuesta no se registran en logs. La tabla de origen se trata como entrada no confiable.  |

### Objetivos operativos

Son la vara contra la que se miden las alarmas de la sección 11. Los valores son una propuesta
inicial, a ajustar con los datos de la etapa 1 del plan.

| Indicador                                   | Objetivo                                        | Cómo se mide                                    |
| ------------------------------------------- | ----------------------------------------------- | ----------------------------------------------- |
| Tasa de finalización del día, por proveedor | ≥ 99 % en estado terminal distinto de `expired` | Informe de conciliación                         |
| Registros faltantes                         | 0                                               | Informe de conciliación                         |
| Violaciones de I1                           | 0                                               | Ninguna llamada simultánea vista por la API     |
| Atraso del planificador                     | ≤ 2 minutos                                     | Minuto actual − marca del planificador          |
| Mensajes en la cola de descartados          | 0 al cierre del día                             | Métrica de la cola                              |
| Llamadas que empiezan después del cierre    | 0                                               | Hora de inicio de cada intento contra el cierre |

Un día sin registros esperados no tiene tasa de finalización: el informe dice "n/a", no 100 %.

### Fuera de alcance

Exponer los resultados a otros sistemas, consultas a pedido fuera del ciclo diario, y la
coordinación con otros consumidores de la misma API.

## 3. Supuestos y preguntas abiertas

El enunciado deja varias cosas sin decir. Cada supuesto tiene al lado qué cambia si resulta falso.
Son las preguntas que haría antes de construir.

| #   | Supuesto                                                                                                     | Si es falso                                                                                                                         |
| --- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| S1  | "Evitar concurrencia" es un límite duro de **una** llamada en vuelo por proveedor, no un límite de tasa.     | Si un proveedor admite k llamadas, se le dan k carriles (no construido; sección 14).                                                |
| S2  | Repetir una consulta es inocuo, o la API respeta `Idempotency-Key`.                                          | Habría que pasar a "como mucho una vez" y aceptar consultas perdidas ([ADR 0002](adr/0002-la-ejecucion-es-la-fuente-de-verdad.md)). |
| S3  | "Dos lambdas" significa dos funciones encadenadas detrás de un endpoint HTTP.                                | Solo cambia el valor del enfriamiento tras un timeout.                                                                              |
| S4  | "Diaria" es un día de 24 horas con una hora de inicio única para todo el despliegue.                         | Con un cierre por país hace falta un calendario por proveedor.                                                                      |
| S5  | Lo que no terminó en el día no se arrastra al siguiente.                                                     | Cambia la regla de vencimiento y aparece un atraso sin techo.                                                                       |
| S6  | La tabla es relacional, se puede leer directo y se le puede **agregar un índice**.                           | Réplica de lectura o copia propia del catálogo; el resto no cambia.                                                                 |
| S7  | La tabla cambia durante el día: altas, bajas y cambios de proveedor.                                         | Se podrían quitar tres ramas del worker.                                                                                            |
| S8  | Los códigos HTTP de la API siguen su significado estándar.                                                   | Se ajusta la tabla de clasificación, que es una sola función.                                                                       |
| S9  | La cantidad de proveedores y su reparto **no se conocen**. Se trabajó con 50 proveedores y reparto desigual. | Ver sección 10: es el dato que más cambia el resultado.                                                                             |
| S10 | Las respuestas pesan del orden de 1 KB y pueden contener datos personales.                                   | Cambian el almacenamiento y la retención.                                                                                           |

Preguntas sin respuesta que bloquean la salida a producción: cuántos proveedores hay y cuántos
registros tiene cada uno; la latencia real por proveedor; el timeout configurado en las lambdas
de la API; cuánto tiempo hay que conservar los resultados; quién más llama a esa API.

### La API interna: lo que no se sabe y por qué importa igual

El enunciado dice solo que la API "ejecuta dos lambdas" y que todo está en la misma región y
cuenta. No dice qué hacen ni cuánto tardan. Aun así, el dato condiciona el diseño en tres puntos:

| Consecuencia                                                                                                                                                                                                                    | Qué se hizo                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Cupo de concurrencia compartido.** Lambda permite 1.000 ejecuciones simultáneas por región y cuenta, entre todas las funciones. Cada llamada nuestra ocupa dos.                                                               | Workers en Fargate, que no usan ese cupo ([ADR 0010](adr/0010-workers-en-fargate-planificador-en-lambda.md)). Los carriles son además el techo de llamadas simultáneas a la API (sección 10).                     |
| **Latencia variable.** Dos funciones encadenadas pueden sumar dos arranques en frío.                                                                                                                                            | Los 0,8 s de latencia son un supuesto; se miden en la etapa 1 del plan.                                                                                                                                           |
| **Nuestro timeout no frena la llamada.** Si el worker corta a los 30 s, las lambdas siguen hasta terminar o hasta su propio timeout (hasta 15 minutos). Si la segunda es la que llama al proveedor, el proveedor sigue ocupado. | Enfriamiento del proveedor hasta `inicio de la llamada + DOWNSTREAM_MAX_DURATION_MS` ([ADR 0004](adr/0004-exclusion-por-proveedor-grupo-fifo-mas-lease.md)). Su valor correcto es el timeout real de las lambdas. |

Preguntas para el equipo que opera la API:

- ¿Qué timeout tienen las dos lambdas? Fija `DOWNSTREAM_MAX_DURATION_MS`.
- ¿La segunda lambda es la que llama al proveedor? Confirma por qué importa no superponer
  llamadas.
- ¿Respetan `Idempotency-Key`? Es el supuesto S2.
- ¿Tienen concurrencia reservada? Si la tienen, nuestro tráfico no le quita cupo a otras funciones
  de la cuenta ni al revés.

## 4. Entidades

| Entidad             | Qué es                                                                                                | Identidad              |
| ------------------- | ----------------------------------------------------------------------------------------------------- | ---------------------- |
| Registro            | Fila de la tabla de origen. No es nuestra; solo se le agrega un índice.                               | `id`                   |
| Fecha operativa     | Día de 24 horas exactas que empieza a una hora configurable sobre UTC.                                | `'YYYY-MM-DD'`         |
| Slot                | Minuto del día operativo, de 0 a 1.439. Cada registro tiene uno fijo.                                 | `hash(id) mod 1440`    |
| **Ejecución**       | La consulta de un registro en una fecha. Guarda intentos, estado y resultado. Es la fuente de verdad. | `(registro, fecha)`    |
| Intento             | Una llamada a la API dentro de una ejecución.                                                         | número, desde 1        |
| Mensaje             | Permiso para empezar un intento: `{ registro, proveedor, fecha, intento }`. No es estado.             | clave de deduplicación |
| Lease               | Permiso exclusivo y con vencimiento para llamar a un proveedor.                                       | proveedor              |
| Salud del proveedor | Cortacircuito y pausas de un proveedor.                                                               | proveedor              |

Estados de una ejecución:

```mermaid
stateDiagram-v2
  [*] --> in_progress: empieza el intento 1
  [*] --> retry_scheduled: proveedor pausado (se estaciona)
  [*] --> expired: el mensaje llegó después del cierre
  retry_scheduled --> in_progress: empieza el intento siguiente
  retry_scheduled --> expired: cierre del día
  in_progress --> succeeded: respuesta 2xx
  in_progress --> failed: error no reintentable
  in_progress --> retry_scheduled: error reintentable, quedan intentos y tiempo
  in_progress --> exhausted: error reintentable, sin intentos
  in_progress --> expired: error reintentable, sin tiempo
  in_progress --> cancelled: el registro ya no existe
  retry_scheduled --> cancelled: el registro ya no existe
  succeeded --> [*]
  failed --> [*]
  exhausted --> [*]
  expired --> [*]
  cancelled --> [*]
```

Un estado terminal no se reabre. Seis invariantes definen "correcto" y cada uno tiene tests que
fallan si se rompe (tabla completa en el [README](../README.md#invariants)):

| #   | Invariante                                                                              |
| --- | --------------------------------------------------------------------------------------- |
| I1  | Nunca hay dos llamadas en vuelo al mismo proveedor.                                     |
| I2  | Como mucho una ejecución por registro y fecha, con un solo resultado terminal.          |
| I3  | El intento N empieza solo si terminaron los anteriores; nunca más de `MAX_ATTEMPTS`.    |
| I4  | Ninguna llamada empieza después del cierre de su día.                                   |
| I5  | Nada se pierde en silencio: termina en un estado terminal o la conciliación lo informa. |
| I6  | Procesar dos veces cualquier mensaje o tick no cambia el resultado.                     |

## 5. Arquitectura

### 5.1 Diagrama

```mermaid
flowchart LR
  subgraph existente["Ya existe (no es de este sistema)"]
    SRC[("Tabla de origen<br/>id, proveedor, endpoint, body")]
    API["API interna<br/>dos lambdas"]
  end

  SCH["EventBridge Scheduler<br/>cada minuto y al cierre del día"]

  subgraph lambda["AWS Lambda"]
    PLAN["Planificador<br/>concurrencia reservada 1"]
    RECON["Conciliación diaria"]
  end

  Q[["SQS FIFO<br/>grupo = proveedor"]]
  DLQ[["Cola de descartados"]]

  subgraph ecs["ECS Fargate, 2 zonas"]
    W["Workers<br/>2 tareas o más"]
    OPS["API de operaciones"]
  end

  DB[("RDS PostgreSQL Multi-AZ<br/>ejecuciones, leases,<br/>salud, marca del planificador")]
  S3[("S3<br/>respuestas grandes")]
  CW["CloudWatch<br/>logs, métricas, alarmas"]

  SCH --> PLAN
  SCH --> RECON
  PLAN -- "1 lee el slot del minuto" --> SRC
  PLAN -- "2 encola el intento 1" --> Q
  PLAN -- "reintentos vencidos" --> DB
  Q -- "3 un mensaje por proveedor a la vez" --> W
  W -- "4 lee endpoint y body" --> SRC
  W -- "5 toma el lease y guarda el intento" --> DB
  W -- "6 POST" --> API
  W -- "7 guarda el resultado y suelta el lease" --> DB
  W -. "si no entra en línea" .-> S3
  Q -. "tras 10 recepciones" .-> DLQ
  RECON -- "compara catálogo y ejecuciones" --> DB
  RECON --> SRC
  OPS --> DB
  W -.-> CW
  PLAN -.-> CW
```

### 5.2 Componentes

| Componente            | Responsabilidad                                                                                             | En Docker hoy                       | Propuesto en AWS                          | ADR                                                                                                                              |
| --------------------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Planificador          | Cada tick: encola los slots vencidos, reencola reintentos, recupera intentos trabados. No crea ejecuciones. | Proceso, cada 15 s (2 s en la demo) | Lambda + EventBridge Scheduler, cada 60 s | [0003](adr/0003-slots-por-hash-y-planificacion-justo-a-tiempo.md), [0010](adr/0010-workers-en-fargate-planificador-en-lambda.md) |
| Cola                  | Entrega al menos una vez; un mensaje por proveedor a la vez; reentrega si el worker muere.                  | ElasticMQ                           | SQS FIFO                                  | [0009](adr/0009-cola-sqs-fifo-con-un-grupo-por-proveedor.md)                                                                     |
| Workers               | Deciden qué hacer con cada mensaje, llaman a la API, clasifican el resultado y lo guardan.                  | 2 contenedores                      | ECS Fargate                               | [0004](adr/0004-exclusion-por-proveedor-grupo-fifo-mas-lease.md), [0010](adr/0010-workers-en-fargate-planificador-en-lambda.md)  |
| Almacén de estado     | Ejecuciones, leases, salud de proveedores, marca del planificador. Escrituras condicionales.                | Postgres 17                         | RDS PostgreSQL Multi-AZ                   | [0011](adr/0011-estado-en-postgresql-gestionado.md)                                                                              |
| Almacén de respuestas | Respuestas que superan `MAX_INLINE_RESPONSE_BYTES`.                                                         | Tabla en Postgres                   | S3 (adaptador por escribir)               | [0011](adr/0011-estado-en-postgresql-gestionado.md)                                                                              |
| Conciliación          | Cierra el día: vence lo abierto, detecta registros sin ejecución, arma el informe.                          | CLI y API                           | Lambda agendada                           | [0007](adr/0007-dia-operativo-con-vencimiento-y-conciliacion.md)                                                                 |
| API de operaciones    | Informe del día, estado de una ejecución, salud de un proveedor, pausar y reanudar.                         | Contenedor                          | ECS Fargate, balanceador interno          | [0012](adr/0012-api-de-operaciones-interna-con-un-token.md)                                                                      |

Cada componente responde tres preguntas: qué lo dispara, qué pasa si corre dos veces y qué pasa
si muere a mitad de camino.

| Componente               | Qué lo dispara                      | Si corre dos veces                                                          | Si muere a mitad                                                                                    |
| ------------------------ | ----------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Planificador             | El reloj, cada minuto               | La marca avanza con escritura condicional; la cola deduplica lo ya encolado | La marca no avanzó: el tick siguiente repite el slot y la deduplicación absorbe lo que había salido |
| Bomba de reintentos      | Cada tick del planificador          | Encola dos veces el mismo intento; el worker descarta el segundo            | Encoló sin marcar: el próximo tick vuelve a encolar. Nunca marca sin encolar                        |
| Recuperación de trabados | Cada tick del planificador          | El guardado por versión deja pasar a uno solo                               | Lo que no llegó a guardar se vuelve a encontrar en el tick siguiente                                |
| Worker                   | Un mensaje de la cola               | El segundo encuentra la ejecución avanzada y confirma sin llamar            | El mensaje vuelve tras la visibilidad; un intento abierto se cierra como interrumpido               |
| Conciliación             | El reloj, una vez por día, o a mano | Vencer lo ya vencido no cambia nada; el informe sale igual                  | Lo vencido queda vencido; se vuelve a correr                                                        |
| API de operaciones       | Una persona                         | Pausar o reanudar dos veces deja el mismo estado                            | Nada a medias: cada operación es una escritura                                                      |

Todo lo que depende de un servicio está detrás de un puerto
([ADR 0001](adr/0001-capacidades-hexagonales-y-servicios-detras-de-puertos.md)). Los mismos casos
de uso corren en memoria, en Docker y en los handlers de Lambda, y cada adaptador pasa la misma
suite de contrato que su par en memoria.

### 5.3 Interfaces

No hay API de negocio: el sistema lo dispara el reloj. Las interfaces son tres.

**Hacia la API interna.** `POST <endpoint del registro>` con el `body` tal cual está guardado,
byte por byte. Además de `Content-Type` y `Accept`, lleva cuatro encabezados propios:
`Idempotency-Key` (registro y fecha, igual en todos los intentos), `X-Provider`, `X-Attempt` y
`X-Correlation-Id` (repite el `Idempotency-Key`). El `endpoint` se resuelve contra una
URL base y se rechaza cualquier otro origen; no se siguen redirecciones.

**Mensaje en la cola.** `{ recordId, provider, businessDate, attempt }`. Grupo: el proveedor.

**API de operaciones**, con token y solo en red interna:

| Ruta                                  | Para qué                                  |
| ------------------------------------- | ----------------------------------------- |
| `GET /v1/reports/:date`               | Resumen del día por estado. Solo lectura. |
| `POST /v1/reports/:date/reconcile`    | Conciliación completa.                    |
| `GET /v1/executions/:date/:recordId`  | Una ejecución con sus intentos.           |
| `GET /v1/providers/:provider`         | Salud de un proveedor.                    |
| `POST /v1/providers/:provider/pause`  | Pausa manual, hasta una semana.           |
| `POST /v1/providers/:provider/resume` | Levanta la pausa.                         |

## 6. Flujos

### 6.1 Una consulta que sale bien

```mermaid
sequenceDiagram
  autonumber
  participant P as Planificador
  participant C as Tabla de origen
  participant Q as SQS FIFO
  participant W as Worker
  participant D as Almacén de estado
  participant A as API interna

  P->>C: registros del slot de este minuto
  P->>Q: un mensaje por registro, intento 1, grupo = proveedor
  P->>D: avanza la marca del planificador (condicional)
  Q->>W: entrega el mensaje y bloquea el grupo
  W->>D: busca la ejecución (no existe todavía)
  W->>C: lee endpoint y body
  W->>D: lee la salud del proveedor y toma el lease
  W->>D: guarda la ejecución con el intento 1 en curso
  W->>A: POST con Idempotency-Key
  A-->>W: 200 y la respuesta
  W->>D: guarda el resultado sobre la versión leída
  W->>D: actualiza la salud y suelta el lease
  W->>Q: borra el mensaje y libera el grupo
```

El planificador no escribe ejecuciones. La ejecución nace en el paso 8, cuando el worker ya
tiene el lease. Así no existe una escritura doble (cola y base) que pueda quedar a medias.

### 6.2 Un error reintentable

```mermaid
sequenceDiagram
  autonumber
  participant Q as SQS FIFO
  participant W as Worker
  participant D as Almacén de estado
  participant A as API interna
  participant P as Planificador

  W->>A: POST (intento 1)
  A-->>W: 500
  W->>D: guarda retry_scheduled con la hora del próximo intento
  W->>Q: borra el mensaje (el proveedor sigue con otros registros)
  Note over D: la espera vive en la ejecución, no en la cola
  P->>D: lista reintentos vencidos
  P->>Q: encola el intento 2
  P->>D: marca el reintento como encolado
  Q->>W: entrega el intento 2
```

SQS FIFO no admite demora por mensaje, y dejar el mensaje invisible frenaría a todos los
registros del proveedor. Por eso el backoff se guarda en la ejecución
([ADR 0005](adr/0005-el-backoff-vive-en-la-ejecucion.md)). El paso 6 va antes que el 7 a
propósito: si el planificador muere entre los dos, el reintento se duplica, nunca se pierde.

### 6.3 Qué decide el worker con cada mensaje

```mermaid
flowchart TD
  M["Llega un mensaje"] --> T{"¿La ejecución ya terminó?"}
  T -- sí --> ACK1["Confirmar: es un duplicado"]
  T -- no --> V{"¿Pasó el cierre del día?"}
  V -- sí --> EXP["Vencer la ejecución y confirmar"]
  V -- no --> R{"¿El registro existe?"}
  R -- no --> CAN["Cancelar y confirmar"]
  R -- "cambió de proveedor" --> RUT["Reencolar con el proveedor correcto"]
  R -- sí --> N{"¿El intento del mensaje es el que sigue?"}
  N -- "es más viejo" --> ACK2["Confirmar: mensaje viejo"]
  N -- "ya empezó: reentrega" --> L{"¿Su lease sigue vigente?"}
  L -- sí --> H1["Retener: la llamada sigue en curso"]
  L -- no --> REC["Cerrar el intento como interrumpido y reintentar"]
  N -- sí --> PA{"¿Proveedor pausado?"}
  PA -- "sí, pocas retenciones" --> H2["Retener: frena a todo el proveedor"]
  PA -- "sí, muchas retenciones" --> PK["Estacionar sin gastar un intento"]
  PA -- no --> LE{"¿Se obtuvo el lease?"}
  LE -- no --> H3["Retener unos segundos"]
  LE -- sí --> CALL["Guardar el intento, revisar el cierre otra vez y llamar"]
```

Cada rama tiene su test en
[process-execution.spec.ts](../src/dispatch/application/use-cases/process-execution.spec.ts),
salvo el último control del cierre, justo antes de enviar, que se prueba en
[invariants-regressions.spec.ts](../test/unit/invariants-regressions.spec.ts).

## 7. Decisiones

Cada fila resume un ADR. Del 0001 al 0008 y el 0012 están implementados; del 0009 al 0011 son
la recomendación para AWS.

| Decisión                                                                                                   | Por qué                                                                                                | Lo que se descartó                                                                     |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| [0001](adr/0001-capacidades-hexagonales-y-servicios-detras-de-puertos.md) Lógica separada de los servicios | La concurrencia tiene que poder probarse y simularse sin nube.                                         | Handlers con el SDK directo; orquestar con Step Functions.                             |
| [0002](adr/0002-la-ejecucion-es-la-fuente-de-verdad.md) La ejecución es la fuente de verdad                | No se puede garantizar "exactamente una llamada"; sí "un solo resultado" con operaciones idempotentes. | Confirmar antes de llamar; outbox con 1M de inserciones previas.                       |
| [0003](adr/0003-slots-por-hash-y-planificacion-justo-a-tiempo.md) Slots por hash, justo a tiempo           | Carga pareja y cola siempre corta; a la tabla ajena solo se le agrega un índice.                       | Encolar todo al inicio; un schedule por registro; Distributed Map.                     |
| [0004](adr/0004-exclusion-por-proveedor-grupo-fifo-mas-lease.md) Dos barreras de exclusión                 | El grupo FIFO falla cuando vence la visibilidad o la API sigue trabajando tras un timeout.             | Solo FIFO; solo candado; una cola por proveedor.                                       |
| [0005](adr/0005-el-backoff-vive-en-la-ejecucion.md) Backoff en la ejecución                                | FIFO no demora por mensaje, y esperar en la cola frena a todo el proveedor.                            | Visibilidad como backoff; cola de demora; `maxReceiveCount` como política.             |
| [0006](adr/0006-clasificacion-de-errores-con-alcance.md) Errores con alcance                               | Un `429` o un `401` hablan del proveedor, no del registro.                                             | "5xx sí, 4xx no"; clasificar en el cliente HTTP.                                       |
| [0007](adr/0007-dia-operativo-con-vencimiento-y-conciliacion.md) Día con vencimiento y conciliación        | El atraso no puede acumularse de un día al otro, y lo perdido tiene que verse.                         | Arrastrar pendientes; ventana móvil; reintentar sin límite.                            |
| [0008](adr/0008-suites-de-contrato-y-simulador-determinista.md) Simulador y contratos                      | Los errores de concurrencia no aparecen en tests de ejemplo.                                           | Solo tests unitarios; solo pruebas contra servicios emulados.                          |
| [0009](adr/0009-cola-sqs-fifo-con-un-grupo-por-proveedor.md) SQS FIFO _(propuesto)_                        | La exclusión por grupo la da el servicio.                                                              | SQS estándar; Kinesis; la base como cola.                                              |
| [0010](adr/0010-workers-en-fargate-planificador-en-lambda.md) Workers en Fargate _(propuesto)_             | Carga constante que pasa el tiempo esperando: Lambda cobra esa espera y comparte cupo con la API.      | Todo en Lambda; todo en Fargate.                                                       |
| [0011](adr/0011-estado-en-postgresql-gestionado.md) PostgreSQL gestionado _(propuesto)_                    | Es el motor sobre el que está probado todo; la conciliación es SQL.                                    | DynamoDB + S3; Aurora Serverless v2.                                                   |
| [0012](adr/0012-api-de-operaciones-interna-con-un-token.md) API de operaciones interna                     | Operar sin tocar la base; dos rutas cambian el comportamiento y una devuelve datos de clientes.        | Operar con CLI y SQL; identidad por persona; API Gateway; envoltorio `{ data, meta }`. |

## 8. Los cuatro puntos que más se discuten

### 8.1 Por qué el grupo FIFO no alcanza

SQS FIFO no entrega otro mensaje de un grupo mientras haya uno en vuelo. Parece suficiente y no
lo es en dos casos concretos:

- **Vence la visibilidad.** Si el worker tarda más que el timeout de visibilidad, la cola
  reentrega el mensaje a otro worker mientras la primera llamada sigue en curso.
- **La API sigue trabajando.** Nuestro timeout corta la conexión, pero las lambdas del otro lado
  pueden seguir ejecutando. Si se manda la consulta siguiente, hay dos en vuelo aunque de nuestro
  lado haya una sola.

La respuesta son tres medidas:

```
|--- llamada: hasta 30 s ---|
|--- lease del proveedor: 45 s -----------|
|--- visibilidad del mensaje: 180 s -----------------------------------------|
```

1. Un **lease** por proveedor en el almacén, con vencimiento mayor que el timeout de la llamada.
   La configuración se valida al arrancar y el proceso no levanta si la regla no se cumple.
2. Ante una **reentrega** de un intento ya empezado, el worker mira el lease del proveedor que
   ese intento estaba llamando. Si sigue vigente, espera; si venció, cierra el intento como
   interrumpido.
3. Tras un **timeout**, el proveedor queda bloqueado hasta que la llamada anterior tuvo tiempo de
   terminar del otro lado.

**Límite conocido.** Un lease no es un candado perfecto: si un worker se congela más que el
margen (15 s) después de tomarlo y antes de enviar, puede llamar con el lease vencido. La
solución completa es un _fencing token_ que valide la API, y la API no lo hace. Está reproducido
como escenario: `pnpm simulate -- --preset known-limit-freeze`.

### 8.2 Por qué no se encola todo al empezar el día

Sería lo más simple y falla por tres motivos:

- **No reparte.** Los proveedores chicos terminarían en minutos.
- **SQS FIFO solo examina los primeros 120.000 mensajes** para decidir qué grupos puede entregar.
  Con el día entero en la cola, el atraso de un proveedor grande deja sin servicio a los demás.
- **Una falla del planificador sería de todo o nada.**

En cambio, el planificador encola por minuto y guarda una marca. Si se cae, retoma desde la
marca. Si corre dos veces, una de las dos pierde la escritura condicional y se detiene; lo que
ya había encolado lo descarta la deduplicación de la cola.

### 8.3 Qué se reintenta y qué no

| Resultado                                         | Clase           | Alcance   | Efecto                                                     |
| ------------------------------------------------- | --------------- | --------- | ---------------------------------------------------------- |
| 2xx                                               | éxito           | —         | Cierra el cortacircuito.                                   |
| 400, 404, 409, 422 y demás 4xx; 3xx               | no reintentable | registro  | La ejecución termina `failed`.                             |
| 401, 403                                          | reintentable    | proveedor | Pausa al proveedor. No marca como fallida a toda la tabla. |
| 429, 503                                          | reintentable    | proveedor | Pausa respetando `Retry-After`.                            |
| 408, 425, 500, 502, 504, error de red             | reintentable    | registro  | Cuenta para el cortacircuito.                              |
| Timeout                                           | reintentable    | registro  | Cuenta para el cortacircuito y enfría al proveedor.        |
| Respuesta 2xx demasiado grande; endpoint inválido | no reintentable | registro  | Reintentar daría lo mismo.                                 |

Hasta 5 intentos, con espera aleatoria entre 0 y `30 s × 2^(intento−1)` (mínimo 5 s, máximo
30 minutos), nunca antes de que termine la pausa del proveedor y nunca después del cierre del
día. Cinco fallas seguidas abren el cortacircuito del proveedor; el tiempo de apertura se
duplica hasta 30 minutos. Mientras el proveedor está pausado **no se gastan intentos** de ningún
registro.

### 8.4 Cómo se sabe que no se perdió nada

Un mensaje que nunca se encoló no deja rastro en la cola ni en la base. Por eso al cierre del
día la conciliación recorre el catálogo y lo compara con las ejecuciones:

- lo que quedó abierto pasa a `expired`;
- un registro sin ejecución cuenta como **faltante**, con una muestra de ids;
- el informe da totales por estado y por proveedor.

Con 1.000.000 de registros y 999.000 ejecuciones, la conciliación tardó 11 segundos en local y
encontró los 1.000 faltantes.

## 9. Casos borde y fallas

"Probado" indica dónde hay un test que cubre la fila: U = unitario, S = simulador, I =
integración, E = punta a punta.

### Fallas del propio sistema

| Qué pasa                                                 | Qué hace el sistema                                                                                                            | Probado |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------- |
| El worker muere antes o durante la llamada               | El mensaje vuelve; con el lease vencido, el intento se cierra como interrumpido y se reintenta. Gasta un intento.              | U, S    |
| El worker muere después de guardar, antes de confirmar   | El mensaje vuelve, la ejecución ya es terminal, se confirma sin llamar.                                                        | U, S    |
| El mensaje se reentrega con la llamada todavía en curso  | El lease sigue vigente: se retiene. No hay segunda llamada.                                                                    | U, S    |
| El mismo mensaje llega dos veces                         | El segundo encuentra la ejecución avanzada y se descarta.                                                                      | U, S    |
| El planificador se dispara dos veces o hay dos corriendo | La marca avanza con escritura condicional; el que pierde termina sin error.                                                    | U, S    |
| El planificador está caído una hora                      | Al volver planifica los slots atrasados y el atraso se absorbe.                                                                | U, S    |
| El planificador está caído durante el cambio de día      | Los slots del día anterior que quedaron sin planificar se informan como faltantes. No se recuperan.                            | U       |
| Otro proceso guardó la ejecución primero                 | El guardado devuelve `stale`. Antes de llamar: se suelta el lease y se retiene. Después: el resultado se descarta y se cuenta. | U, I    |
| Despliegue a mitad del día                               | Con SIGTERM el worker deja de recibir y termina lo que tiene en vuelo.                                                         | U       |
| Un worker se congela con el lease tomado                 | Límite conocido de I1 (sección 8.1).                                                                                           | S       |

### Fallas de lo que rodea al sistema

| Qué pasa                                                    | Qué hace el sistema                                                                                                                                                                    | Probado |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| La API devuelve 500, 502 o 504, o no conecta, durante horas | Se abre el cortacircuito del proveedor. Una llamada de prueba por ventana. Los demás proveedores no se enteran. Un 503 pausa igual que un 429.                                         | U, S    |
| La API pide espera (429 con `Retry-After`)                  | Pausa al proveedor por ese tiempo, con tope de una hora.                                                                                                                               | U, S, E |
| La API no responde                                          | Timeout a los 30 s, reintento, y enfriamiento del proveedor.                                                                                                                           | U, S, E |
| Vence la credencial (401)                                   | Pausa al proveedor. Ningún registro queda como fallido por eso.                                                                                                                        | U       |
| El proveedor sigue pausado al cierre                        | Sus ejecuciones pasan a `expired`, contadas por proveedor.                                                                                                                             | U, S    |
| Cae el almacén de estado                                    | Sin lease no hay llamada. Los mensajes se reentregan. Tras 10 recepciones (unos 30 minutos) pasan a la cola de descartados y hay que reinyectarlos a mano.                             | parcial |
| Cae la cola                                                 | El planificador no avanza la marca y reintenta en el tick siguiente.                                                                                                                   | —       |
| Un mensaje ilegible en la cola                              | Nunca se confirma: vuelve cada 180 s, frena a su proveedor y tras 10 recepciones (unos 30 minutos) pasa a descartados. Solo puede venir de un error nuestro o de una inyección manual. | U       |

### Datos

| Qué pasa                                                     | Qué hace el sistema                                                                                                                                                                               | Probado |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| Una fila mal cargada (proveedor vacío, sin `body`)           | Se saltea, se cuenta y el día sigue. Aparece en el informe como registro inválido.                                                                                                                | U, I    |
| Un `endpoint` que apunta a otro host                         | No se llama. `failed`, sin reintentos.                                                                                                                                                            | U, I    |
| Una respuesta enorme                                         | La lectura tiene tope. Una respuesta 2xx que lo supera termina `failed`, sin reintento; una de error se corta y se clasifica por su código. Si entra pero es grande, va al almacén de respuestas. | U, I    |
| Un `body` con números grandes o decimales                    | Se envía byte por byte, sin pasar por un parser que redondee.                                                                                                                                     | U, I    |
| Ids numéricos (`BIGINT`)                                     | La paginación ordena por la columna real, no por su texto.                                                                                                                                        | I       |
| Se borra un registro durante el día                          | Su ejecución pasa a `cancelled`.                                                                                                                                                                  | U, S    |
| Un registro cambia de proveedor durante el día               | El mensaje se reencola en el grupo del proveedor nuevo.                                                                                                                                           | U, S    |
| Se agrega un registro cuyo slot ya pasó                      | Corre desde el día siguiente. Hoy figura como faltante.                                                                                                                                           | —       |
| Un proveedor tiene más registros de los que entran en el día | Su cola crece y lo que no llegó vence al cierre. Ver sección 10.                                                                                                                                  | S       |

Las filas marcadas "—" son comportamientos que se deducen del código y no tienen un test
directo. "Parcial" en la caída del almacén: están probados la reentrega cuando el procesamiento
falla y el paso a descartados tras las recepciones máximas, pero ningún test hace caer el
almacén.

## 10. Capacidad y escala

### El techo lo pone el requisito

Con un carril por proveedor, un proveedor con K registros y latencia media L necesita
`K × L` segundos de las 86.400 del día. Dejando 30 % de margen para reintentos:

```
registros por proveedor ≤ 86.400 × 0,7 / L        con L = 0,8 s  →  75.600 registros
```

`pnpm feasibility` hace esta cuenta por proveedor. Con 1M de registros, 50 proveedores y un
reparto desigual (Zipf 1,1) a 800 ms por llamada, **dos proveedores no entran en el día** y un
tercero queda justo: el más grande tiene 261.000 registros y necesitaría 2,4 días de carril.

Esto es lo primero que hay que validar con datos reales (supuesto S9), y es también el primer
límite al escalar N veces: con 10 veces más registros y los mismos 50 proveedores, no entra
ninguno ni con reparto parejo. Las salidas son tres y ninguna es técnica solamente: más
proveedores, una API más rápida, o acordar con cada proveedor cuántas llamadas simultáneas
tolera y darle esa cantidad de carriles.

### Mediciones

En local, con 1.000.000 de filas en Postgres 17 (Docker). No son mediciones en AWS.

| Medida                                              | Valor                        |
| --------------------------------------------------- | ---------------------------- |
| Registros por slot                                  | 616 a 777 (media 694)        |
| Lectura de una página de 500 registros de un slot   | 3 ms                         |
| Planificador, envío secuencial al emulador de SQS   | ≈ 1.170 mensajes por segundo |
| Trabajo del planificador por minuto de reloj        | ≈ 0,6 s                      |
| Tamaño de 999.000 ejecuciones con respuesta de 1 KB | 1,63 GB                      |
| Conciliación de 1.000.000 de registros              | 11 s                         |

### Qué se rompe primero

| Volumen diario                    | 1M              | 10M               | 100M                                  |
| --------------------------------- | --------------- | ----------------- | ------------------------------------- |
| Llamadas por segundo              | 11,6            | 116               | 1.157                                 |
| Mensajes por minuto               | 694             | 6.944             | 69.444                                |
| Carriles necesarios a 0,8 s       | 14              | 133               | 1.323                                 |
| Escrituras por segundo en la base | 58              | 580               | 5.800                                 |
| Almacenamiento por día (1 KB)     | 1,6 GB          | 16 GB             | 163 GB                                |
| Planificador secuencial           | sobra           | sobra             | al límite: hay que enviar en paralelo |
| Cola SQS FIFO                     | sobra           | sobra             | modo de alto rendimiento              |
| Almacén de estado                 | instancia chica | instancia mediana | revisar la decisión (DynamoDB)        |

"Carriles necesarios" es `llamadas por segundo × latencia / 0,7`: la cantidad mínima de llamadas
simultáneas, es decir de proveedores o de carriles por proveedor. Es la fila que manda.

### Cómo se reparte la carga entre los slots

El slot es `hash(id) mod 1440`. Un hash devuelve un número que parece al azar y cambia por completo
ante cualquier cambio de la entrada: ids consecutivos no caen en slots vecinos, y el hash no ve ni
el proveedor ni el orden de carga. Si los primeros 50.000 registros son de un mismo proveedor,
quedan unos 35 por slot durante todo el día, por debajo de los 75 por minuto que admite una sola
llamada a la vez con 0,8 s.

Con rangos de ids (los primeros ~694 al minuto 0 y así) esos 50.000 caerían en los primeros 72
minutos, contra una capacidad de 5.400 llamadas en ese tiempo. El hash existe para que la forma en
que se cargaron los datos no se traslade a la forma en que se reparten las llamadas.

Un proveedor con _n_ registros aparece en un slot dado con probabilidad ≈ 1 − e^(−n/1440): 63 % con
1.440 registros, 97 % con 5.000. Los proveedores grandes están en todos los slots, así que la
cantidad de proveedores por minuto es casi constante y se conoce antes de empezar el día.

### Los dos extremos del reparto por proveedor

| Reparto                                                                          | Qué limita                                                                                                                                                                | Qué se hace                                                                                                                                                              |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Pocos proveedores con muchos registros**                                       | La capacidad de cada proveedor: como mucho ~75.600 registros por día con 0,8 s.                                                                                           | No se arregla con cómputo. Más concurrencia acordada con el proveedor o una API más rápida.                                                                              |
| **Muchos proveedores con pocos registros** (por ejemplo 100.000 con 10 cada uno) | La regla de uno por proveedor casi no frena. Manda `llamadas por segundo × latencia`. El planificador manda el slot entero al empezar el minuto, así que llega en ráfaga. | Los carriles son el freno: 80 carriles vacían un slot de 694 en unos 7 s y limitan a 80 las llamadas simultáneas a la API (160 ejecuciones de Lambda del cupo de 1.000). |

En el segundo extremo, **más tareas empeoran las cosas**. Con 680 carriles el slot saldría entero
en menos de un segundo: va contra "distribuidas a lo largo del día", pide unas 1.300 ejecuciones de
Lambda simultáneas a una cuenta que admite 1.000, y no adelanta el día, porque el slot siguiente
llega igual a su minuto.

### Cuándo agregar tareas

- **Por disponibilidad:** siempre dos, en zonas distintas.
- **Por volumen:** cuando los carriles no alcanzan para vaciar cada slot dentro de su minuto, es
  decir cuando `tareas × 40 < llamadas por segundo × latencia / 0,7`. Lo mueven el volumen total y
  la latencia, no la cantidad de proveedores. Con 1M y 0,8 s alcanzan 14 carriles; con 10M, 133
  (4 tareas).
- **Nunca por largo de cola.** Una cola llena de mensajes de un solo proveedor se atiende de a uno,
  con o sin más tareas.

Hoy la cantidad de tareas es fija. Las dos formas de ajustarla, ninguna construida:

1. **Una vez por día.** El volumen y los proveedores salen del catálogo, y el slot de cada registro
   se conoce de antemano. Un paso de la conciliación puede fijar la cantidad deseada del servicio
   de ECS para el día siguiente.
2. **Durante el día.** El worker publica la ocupación de sus carriles y ECS Service Auto Scaling
   mantiene ese valor debajo de un umbral. Si los carriles siguen llenos cuando llega el slot
   siguiente, hay atraso y hace falta otra tarea.

El planificador no decide la escala aunque conozca los proveedores de cada slot. Tiene un solo
trabajo, no necesita permisos sobre ECS, y decidir 1.440 veces por día daría el mismo número.

## 11. Operación

### Observabilidad

- **Logs** en JSON. Cada línea del worker lleva `executionId`, `provider`, `attempt`,
  `deliveryCount` y `correlationId`. El `correlationId` es el mismo valor que la API interna
  recibe en `X-Correlation-Id`, y la API de operaciones usa el mismo nombre: una sola consulta en
  CloudWatch Logs Insights junta las dos puntas de una llamada. Nunca se loguea el `body` ni la
  respuesta.
- **Errores en el log**, siempre con `describeError` (R57). Lleva nombre, código del catálogo,
  mensaje recortado a 300 caracteres, credenciales de URL y tokens Bearer borrados, y las
  primeras líneas del stack. Un `unhandledRejection` o `uncaughtException` deja una línea
  estructurada y termina el proceso con código 1, para que el orquestador lo reemplace.
- **Métricas** en formato EMF de CloudWatch, todas del catálogo `METRIC` (R56). Sin el id de
  registro como dimensión.
- **Salud.** Cada proceso tiene una señal de vida que no hace I/O, y la API
  tiene además una de disponibilidad que sí mira las dependencias.
  - **API de operaciones.** `GET /health/live` responde desde memoria, sin autenticación:
    `{"status":"up","version":"1.4.0","commit":"abc1234","uptimeSeconds":90}`. Es el chequeo del
    contenedor. No toca la base a propósito: una caída de la base no tiene que reiniciar todas las
    tareas en bucle. `GET /health/ready` también es público y revisa la base: 200 `ready` o 503
    `not_ready`. Cada sonda tiene 2 s de tope, y la respuesta se guarda 1 s y se comparte entre
    pedidos simultáneos, así que muchos clientes no apilan consultas sobre una base con problemas.
    No dice por qué cayó la dependencia: el motivo va al log como aviso `not ready` con
    `down: "database:unreachable"`. Es el chequeo del grupo de destino del ALB: si falla, la tarea
    sale de rotación y nada más. Los pedidos de salud exitosos se loguean
    en `debug`.
  - **Worker y planificador.** No tienen puerto: cada uno escribe un archivo de latido y el
    chequeo del contenedor (`dist/entrypoints/<proceso>/healthcheck.js`) falla si el latido supera
    su límite. El límite viaja en el mismo archivo.
    - Worker: cada ciclo late después de cada vuelta, y el archivo guarda el latido del ciclo más
      atrasado, así que un solo ciclo colgado alcanza para marcar el proceso. Límite: el doble de
      la suma de la espera de la cola, el timeout de la llamada y el backoff máximo (140 s con los
      valores por defecto: 10 s, 30 s y 30 s).
    - Planificador: late en cada pasada. Límite: 2 × (`PLANNER_TICK_MS` + `PLANNER_MAX_RUN_MS`),
      130 s con 15 s y 50 s. En AWS corre en Lambda y lo vigila su métrica de atraso; el latido
      cubre al proceso de larga vida (compose, o si se corre como servicio).
    - El objeto de latido se crea después del arranque, para que la espera de las dependencias no
      lo envejezca.
    - El latido se escribe aunque la vuelta haya fallado, porque reiniciar no arregla una
      dependencia caída. Lo que detecta es un proceso colgado.
    - Si el archivo no se puede escribir, el proceso sigue andando y deja un aviso; el chequeo
      fallará. Por eso, con un sistema de archivos raíz de solo lectura, `/tmp` tiene que ser un
      volumen escribible (tmpfs).
- **Informe diario** de la conciliación: es el indicador principal del sistema.

Las alarmas no están creadas porque no hay infraestructura como código, pero cada una ya tiene
de dónde leer. Lo que SQS publica por su cuenta no se emite desde el código:

| Alarma                                  | Fuente                                                                                | Umbral                      | Qué hacer                                                                       |
| --------------------------------------- | ------------------------------------------------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------- |
| Mensajes en la cola de descartados      | SQS: `ApproximateNumberOfMessagesVisible` de la DLQ                                   | > 0                         | Leer el mensaje, corregir la causa y reinyectarlo a mano.                       |
| Antigüedad del mensaje más viejo        | SQS: `ApproximateAgeOfOldestMessage`                                                  | > 30 min                    | Ver qué proveedor está retenido (`GET /v1/providers/:id`) o si faltan workers.  |
| Mensajes visibles                       | SQS: `ApproximateNumberOfMessagesVisible`                                             | > 50.000                    | Se acerca la ventana de 120.000 de SQS FIFO; pausar al proveedor atrasado.      |
| Atraso del planificador                 | Propia: `planning.lag_slots` (máximo en 5 min); sin datos cuenta como falla           | > 5                         | El planificador no corre o no termina dentro de su presupuesto.                 |
| Faltantes al cierre                     | Propia: `reconciliation.missing`, sin dimensión y por proveedor; solo del día de ayer | > 0                         | Se perdió planificación; el informe trae una muestra de ids.                    |
| Finalización del día                    | Propia: `reconciliation.completion_rate`, sin dimensión y por proveedor               | < 0,99                      | Revisar el informe del día de ese proveedor.                                    |
| Un proveedor pausado de forma sostenida | Propia: `dispatch.message` con `outcome` `provider_paused` o `parked`, por proveedor  | > 0 en 12 períodos de 5 min | Pausa larga o credencial vencida del lado del proveedor.                        |
| Llamadas que fallan                     | Propia: `dispatch.attempt` con `verdict` distinto de `success`, por proveedor         | > 20 % en 15 min            | Mirar el estado del proveedor y su cortacircuito.                               |
| Fallas al procesar mensajes             | Propia: `dispatch.processing_failed`                                                  | > 0 en 3 períodos de 5 min  | Errores fuera de lo esperado (base caída, bug): ver el log con `describeError`. |
| Resultados perdidos por concurrencia    | Propia: `dispatch.completion_lost`                                                    | > 0                         | No debería pasar nunca: indica dos workers sobre la misma ejecución.            |
| Worker colgado                          | Chequeo de salud del contenedor (latido)                                              | 3 fallas seguidas           | ECS reemplaza la tarea; si se repite, buscar la llamada que no vuelve.          |
| Proceso que termina por un error fatal  | Filtro de métricas sobre el log `fatal error, exiting`                                | > 0                         | Leer la línea: trae el evento, el error y el stack.                             |

### Arranque, conexiones y apagado

**Arranque.** Worker, planificador y API de operaciones revisan sus dependencias antes de empezar
a trabajar (la API, antes de `listen`). El worker y el planificador revisan la base y la cola; la
API, la base. Un chequeo nunca rechaza: devuelve `up` o `down` con un problema y si es permanente.

- Base: una consulta lee `max(version)` de `schema_migrations` y exige que sea al menos la última
  migración de esta versión. Un esquema por delante del código es válido: las migraciones solo
  agregan (se expande ahora y se quita en una versión posterior), así que la versión saliente
  sigue andando durante un despliegue gradual. Son permanentes `28P01`, `28000`, `3D000`,
  `42501` (`access_denied`), `3F000` y `42P01` (`schema_behind`). Una conexión rechazada, cortada
  o sin respuesta es `unreachable` y transitoria.
- Cola: `GetQueueAttributes(FifoQueue)`. Tiene que existir y ser FIFO: una cola estándar perdería
  en silencio el orden por proveedor que evita las llamadas simultáneas al mismo proveedor. Una
  cola inexistente o un error de IAM o de credenciales es permanente.
- Lo transitorio se reintenta con espera exponencial (0,5 s, duplicando, hasta 5 s), con 5 s de
  tope por chequeo y hasta un plazo de 30 s. Lo permanente corta la espera al instante.
- Si falla, deja una línea `start-up checks failed, exiting` con `reason` (`permanent` o
  `deadline`) y `down` (por ejemplo `queue:queue_not_found`), y sale con código 3, el mismo de los
  CLI cuando no terminan. Un SIGTERM durante la espera sale con 0.
- Los handlers de Lambda no lo hacen: la fase de inicio tiene tope de 10 s y el primer evento
  muestra el mismo error.
- Al terminar, cada proceso deja un resumen (`worker started`, `planner started`,
  `ops api listening`) con el commit, el tamaño del pool y `shutdownBudgetMs`. Toda línea de log
  lleva `service` y `version`. La versión sale de `APP_VERSION` y `GIT_SHA`, que fija la
  construcción de la imagen (también como etiquetas OCI).

**Conexiones.** Cada conexión lleva `application_name = tapi-dispatcher:<proceso>`, visible en
`pg_stat_activity`. El pool usa `keepAlive`, rota las conexiones a los 1.800 s (tras una
conmutación de RDS o un cambio de DNS las viejas se drenan) y corta del lado del cliente a los
20 s (`statement_timeout` de 15 s más 5 s) por si el servidor no responde nunca. La CLI de
migraciones apaga ese corte porque levanta el `statement_timeout` para crear el índice en paralelo.

| Proceso            | Pool máximo                                          |
| ------------------ | ---------------------------------------------------- |
| Worker             | min(30, concurrencia × mensajes por lectura + 2): 30 |
| Planificador       | 5                                                    |
| API de operaciones | 5                                                    |
| Conciliación       | 3                                                    |
| `lambda-worker`    | 3                                                    |
| `lambda-planner`   | 2                                                    |
| `lambda-reconcile` | 2                                                    |

Las Lambdas usan pools chicos porque escalan sumando instancias, cada una con su pool; sus
sentencias son cortas y no retienen una conexión durante la llamada a la API interna. En AWS se
conectan por RDS Proxy. El presupuesto de conexiones es: tareas de worker × 30 + planificador 5 +
tareas de la API × 5 + concurrencia de Lambda × su pool, y ese total tiene que quedar por debajo de
`max_connections` de RDS menos una reserva para administración y migraciones.

**Apagado.** Con SIGTERM cada proceso termina lo que tiene en curso y sale; si no llega, se
fuerza la salida cuando vence su presupuesto. El orquestador tiene que esperar más que eso.

| Proceso            | Chequeo del contenedor                          | Presupuesto de apagado                                             | Espera del orquestador                       |
| ------------------ | ----------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------- |
| Worker             | Latido (`worker/healthcheck.js`)                | `REQUEST_TIMEOUT_MS` + `WORKER_WAIT_MS` + 15 s: 55 s (30 s y 10 s) | ECS `stopTimeout` 60 s (compose: 25 s)       |
| Planificador       | Latido (`planner/healthcheck.js`)               | `PLANNER_MAX_RUN_MS` + 15 s: 65 s                                  | compose: 70 s                                |
| API de operaciones | `wget /health/live`; el ALB usa `/health/ready` | 15 s: Fastify responde 503 a lo nuevo y vacía lo que está en curso | `deregistration_delay` de 30 s; compose 20 s |

- El `stopTimeout` de Fargate es de 30 s por defecto y 120 s como máximo; el worker necesita 60 s.
- ECS saca el destino del ALB antes de mandar SIGTERM. El `deregistration_delay` por defecto es de
  300 s; con 30 s alcanza.
- El `keepAliveTimeout` por defecto de Fastify (72 s) supera el tiempo ocioso del ALB (60 s), lo
  que evita los 502 por reutilizar una conexión cerrada.
- A propósito no se aborta la espera larga de SQS al recibir SIGTERM: un mensaje recibido y
  descartado quedaría invisible durante todo el plazo de visibilidad y bloquearía el grupo FIFO de
  su proveedor.
- Definición de tarea de ECS recomendada (no hay infraestructura como código en el repositorio):
  chequeo del contenedor con los mismos comandos, intervalo de 30 s, timeout de 5 s, 3 reintentos
  y `startPeriod` de 60 s (el plazo de arranque es de 30 s); chequeo del ALB en `/health/ready`;
  `readonlyRootFilesystem` con `/tmp` como tmpfs; y `NODE_OPTIONS=--max-old-space-size` en cerca
  del 75 % de la memoria de la tarea.
- La imagen no define `HEALTHCHECK`: es una sola imagen para varios procesos y ECS lo ignora. En
  compose, el worker y el planificador usan intervalo de 30 s, timeout de 5 s, `start_period` de
  60 s y 3 reintentos; la API, intervalo de 10 s y timeout de 3 s.

### Seguridad

- La tabla de origen es entrada no confiable: el `endpoint` solo puede resolver al origen de la
  API interna.
- Secretos por entorno, desde Secrets Manager. Un rol de IAM por proceso, con el mínimo
  necesario. Cifrado en reposo en cola, base y bucket.
- Todo en subredes privadas. La API de operaciones no se expone a internet y compara el token en
  tiempo constante.
- Los comandos destructivos del CLI se niegan a correr contra una base que no sea local.
- Con `NODE_ENV=production` la configuración no arranca si `SQS_ENDPOINT` apunta a un emulador,
  si `OPS_API_KEY` es el token de demo o si `DATABASE_URL` no exige TLS (`sslmode=require`,
  `verify-ca` o `verify-full`). La demo de Docker corre la misma imagen y las levanta con
  `DEPLOYMENT_ENV=local`; si falta la variable, siguen activas. Los handlers de Lambda las tienen
  siempre, porque ese runtime no fija `NODE_ENV`.
- La API de operaciones responde solo entradas de su catálogo `PROBLEMS`. Un cuerpo que no se
  puede leer responde `MALFORMED_REQUEST` sin repetir el mensaje del parser, que en Node cita la
  entrada. Un error desconocido responde `INTERNAL_ERROR` genérico y el detalle va al log.

### Costo mensual estimado

us-east-1, 1M de consultas por día, 0,8 s de latencia media, respuestas de 1 KB y 30 días de
retención. Precios verificados el 2026-12-01; las cantidades son supuestos.

| Pieza                                             | Cálculo                          | US$ al mes |
| ------------------------------------------------- | -------------------------------- | ---------- |
| Workers: 2 tareas Fargate de 0,5 vCPU y 1 GB      | 2 × 730 h × 0,0247               | 36         |
| API de operaciones: 1 tarea de 0,25 vCPU y 0,5 GB | 730 h × 0,0123                   | 9          |
| RDS PostgreSQL db.t4g.medium Multi-AZ             | 730 h × 0,129                    | 94         |
| Almacenamiento de la base                         | 50 GB × 0,115                    | 6          |
| SQS FIFO                                          | 63M de pedidos × 0,50 por millón | 32         |
| Lambda y EventBridge Scheduler                    | dentro de la capa gratuita       | 0          |
| **Subtotal**                                      |                                  | **≈ 177**  |

Sin cotizar: logs de CloudWatch (US$ 0,50 por GB), métricas (US$ 0,30 por serie al mes; las que
llevan el proveedor como dimensión se multiplican por la cantidad de proveedores), el balanceador
interno y la red. En sa-east-1, Fargate y RDS cuestan cerca del doble; SQS y Lambda, lo mismo.

## 12. Ciclo de vida de desarrollo

```mermaid
flowchart LR
  A["Especificación<br/>e invariantes"] --> B["ADR por decisión"]
  B --> C["Test primero<br/>código después"]
  C --> D["Pull request chico"]
  D --> E["CI: lint, tipos,<br/>unitarios y contrato,<br/>integración, punta a punta"]
  E --> F["Revisión"]
  F --> G["Imagen y<br/>despliegue a dev"]
  G --> H["Staging:<br/>carga y caos"]
  H --> I["Producción:<br/>un proveedor,<br/>después todos"]
  I --> J["Informe diario<br/>y alarmas"]
  J -. "lo que se aprende" .-> A
```

| Etapa                | Qué se hace                                                                                                                                                                                                                                                   | Estado                                   |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| Requisitos           | Supuestos explícitos y preguntas abiertas (sección 3). Invariantes escritos antes que el código.                                                                                                                                                              | Hecho                                    |
| Diseño               | Especificación como única fuente de verdad. Un ADR por decisión con alternativas reales.                                                                                                                                                                      | Hecho                                    |
| Construcción         | 58 reglas numeradas, cada una con su forma de verificarse. Las de capas, tiempo y azar las aplica el lint; la de métricas, los tipos.                                                                                                                         | Hecho                                    |
| Pruebas              | Unitarias, de contrato por puerto, de propiedades, simulador, integración y punta a punta.                                                                                                                                                                    | Hecho en local                           |
| Integración continua | Un flujo de GitHub Actions con Postgres y ElasticMQ como servicios. Las pruebas de integración fallan en CI si el servicio no responde, en lugar de saltearse. También corre búsqueda de secretos, `pnpm audit` de producción y la construcción de la imagen. | Definido; no corrió en GitHub todavía    |
| Revisión             | Pull requests chicos con plantilla (qué, por qué, cómo verificarlo). `CODEOWNERS` por zona: dominio, esquema, colas y cadena de suministro.                                                                                                                   | Hecho con agentes; falta revisión humana |
| Entrega              | Imagen multi-etapa sin root, dependencias con versión exacta. Dependabot semanal agrupado; pnpm no instala versiones con menos de un día publicadas. Infraestructura como código.                                                                             | Imagen hecha; infraestructura no         |
| Despliegue           | Migraciones solo hacia adelante antes de cada versión. Despliegue gradual con apagado ordenado.                                                                                                                                                               | No hecho                                 |
| Salida a producción  | Primero un proveedor, con el resto pausado desde la API de operaciones; después por tandas.                                                                                                                                                                   | No hecho                                 |
| Operación            | Informe diario, alarmas con su fuente y su acción (sección 11), revisión posterior a cada incidente.                                                                                                                                                          | Métricas hechas; alarmas propuestas      |

### Qué corre en cada cambio

| Control                     | Comando                 | Alcance                                |
| --------------------------- | ----------------------- | -------------------------------------- |
| Lint, formato, tipos, build | `pnpm gate`             | reglas de capas incluidas              |
| Unitarias y de contrato     | `pnpm test`             | adaptadores en memoria, sin Docker     |
| Integración                 | `pnpm test:integration` | contra Postgres y ElasticMQ            |
| Punta a punta               | `pnpm test:e2e`         | un día completo                        |
| Simulador                   | `pnpm simulate`         | todas las fallas a la vez, con semilla |

### Uso de agentes de IA

El código se escribió con agentes de IA, bajo las reglas R45 a R50 del repositorio:

- La especificación y las reglas se escribieron **antes** que el código y fueron el único
  encargo de los agentes.
- El modelo y el esfuerzo se eligieron según el riesgo: el más capaz para el dominio, la
  exclusión y el simulador; el más barato para el andamiaje.
- La revisión la hicieron agentes con contexto limpio, que solo vieron la especificación y el
  código.
- Nada se dio por terminado sin correr los controles, y los resultados se informan tal cual.

Lo que esa forma de trabajo encontró y corrigió: dos errores de concurrencia detectados por el
simulador ([ADR 0008](adr/0008-suites-de-contrato-y-simulador-determinista.md)) y dos errores
graves detectados en revisión (la paginación salteaba registros con ids numéricos; una sola fila
mal cargada frenaba la planificación de todo el día).

## 13. Plan de desarrollo

Las estimaciones son para dos personas y son eso: estimaciones.

| Etapa | Qué se entrega                                                                                                                                                           | Criterio de salida                                                              | Estimación    |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- | ------------- |
| 0     | Dominio, casos de uso, adaptadores locales, simulador, pruebas y demo en Docker.                                                                                         | Controles en verde; demo con 0 violaciones de concurrencia.                     | **Hecho**     |
| 1     | Respuestas a las preguntas de la sección 3, con los dueños de la API y de la tabla. Factibilidad con datos reales por proveedor.                                         | Cada proveedor entra en el día, o hay un acuerdo sobre qué hacer con el que no. | 2 a 3 días    |
| 2     | Infraestructura como código. Adaptador de S3. Particionado y retención de ejecuciones. Chequeos de salud y `stopTimeout` en las definiciones de tarea. Despliegue a dev. | Un día completo en dev contra SQS y RDS reales.                                 | 1 semana      |
| 3     | Prueba de carga con 1M de registros contra una API simulada desplegada. Fallas inyectadas: matar tareas, failover de la base, proveedor caído.                           | I1 a I6 se cumplen en staging; tamaños de instancia confirmados.                | 1 semana      |
| 4     | Producción con **un** proveedor y los demás pausados. Informe diario revisado a mano. Alarmas activas.                                                                   | Cinco días seguidos con finalización completa y sin faltantes.                  | 1 semana      |
| 5     | Resto de los proveedores, por tandas. Guía de operación por alarma.                                                                                                      | Todos los proveedores activos; guardia con procedimientos.                      | 1 a 2 semanas |
| 6     | Según lo que muestre la operación: carriles por proveedor, planificador que no encola para proveedores pausados, calendario por país.                                    | Se decide con datos, no ahora.                                                  | abierto       |

La etapa 1 va primero porque es la única que puede cambiar el diseño. Si un proveedor no entra
en el día, ninguna infraestructura lo arregla.

Riesgos del plan:

| Riesgo                                                               | Qué se hace                                                                   |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Un proveedor no entra en el día con una sola llamada a la vez        | Etapa 1. Se resuelve con el negocio o con el proveedor, no con código.        |
| SQS real se comporta distinto que el emulador                        | Etapa 2: la suite de contrato corre contra SQS antes que cualquier otra cosa. |
| La ventana de 120.000 mensajes deja sin servicio a proveedores sanos | Alarma desde el primer día; `MAX_HOLDS_PER_MESSAGE=1`; etapa 6.               |
| No se puede agregar un índice a la tabla de origen                   | Réplica de lectura o copia del catálogo; cambia un adaptador.                 |
| Repetir una consulta no es inocuo                                    | Etapa 1. Cambia la garantía de entrega (ADR 0002).                            |

## 14. Límites conocidos y lo que no está construido

**Límites del diseño**

- La exclusión por lease no es perfecta ante un worker congelado (sección 8.1).
- El lease cubre solo a este sistema. Otro consumidor de la misma API no lo ve.
- Un atraso grande de uno o varios proveedores puede superar la ventana de 120.000 mensajes de
  SQS FIFO y frenar a los demás ([ADR 0009](adr/0009-cola-sqs-fifo-con-un-grupo-por-proveedor.md)).
- Una caída del almacén de estado de más de media hora manda mensajes a la cola de descartados,
  y nada los reinyecta solo.
- Un `401` o `403` propio de un registro pausaría a todo su proveedor.
- Con los valores por defecto el enfriamiento tras un timeout casi no protege:
  `REQUEST_TIMEOUT_MS` y `DOWNSTREAM_MAX_DURATION_MS` valen 30 s los dos, así que el bloqueo
  termina cuando se detecta el timeout. Asume que las lambdas de la API no siguen más de 30 s; si
  su timeout es mayor, hay que subir `DOWNSTREAM_MAX_DURATION_MS` a ese valor (sección 3).
- Cada slot sale entero al comienzo de su minuto. Con muchos proveedores chicos llega en ráfaga a
  la API interna, y lo único que la frena es la cantidad de carriles (sección 10).
- El cortacircuito es por proveedor y necesita 5 fallas seguidas. Con proveedores de pocos
  registros casi nunca se abre, y si la que cae es la API interna cada proveedor gasta sus
  intentos por separado. No hay un freno global.

**No construido**

- Infraestructura como código, y cualquier despliegue en AWS. Los handlers de Lambda tienen
  tests unitarios y nunca se desplegaron.
- Adaptador de S3 para respuestas grandes. Particionado y retención de la tabla de ejecuciones.
- Más de una llamada simultánea por proveedor.
- Ajuste automático de la cantidad de tareas de workers (sección 10, "Cuándo agregar tareas").
- Reparto de cada slot dentro de su minuto.
- Recuperación de slots de días anteriores y replanificación automática de faltantes.
- Calendario por país o por proveedor.
- Alarmas y tableros. Las métricas que leen ya se emiten (sección 11); falta crearlos junto con la
  infraestructura. Los chequeos de salud ya existen en el código (`/health/live`, `/health/ready` y
  los latidos del worker y del planificador); falta declararlos en las definiciones de tarea.
- Consumo o reinyección automática de la cola de descartados.
- Pruebas de carga. No hay ninguna prueba que corra el flujo completo con 1M de registros.
- Roles en la API de operaciones: hoy es un único token compartido.

## 15. Cómo comprobar lo que dice este documento

Hace falta Node 22, pnpm y Docker.

```sh
pnpm install
pnpm gate                # lint, formato, tipos, tests unitarios, build
pnpm stack:up            # Postgres y ElasticMQ
pnpm test:integration    # 109 tests contra servicios reales
pnpm test:e2e            # un día completo, 9 tests
pnpm demo                # el sistema entero en Docker, con fallas por proveedor
pnpm simulate            # todas las fallas a la vez; verifica I1 a I6
pnpm simulate -- --preset known-limit-freeze   # el límite conocido de I1
pnpm feasibility -- --records 1000000 --providers 50 --skew zipf:1.1 --latency-ms 800
```

Última corrida de la demo (2026-12-01): 300 de 300 registros en estado terminal, 311 llamadas
vistas por la API simulada, como máximo una llamada en vuelo por proveedor y 0 violaciones.
