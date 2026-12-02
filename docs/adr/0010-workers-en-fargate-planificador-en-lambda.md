# 0010 — Cómputo: workers en ECS Fargate; planificador y conciliación en Lambda

- Estado: propuesto (2026-12-01)

## Contexto

Hay tres trabajos con formas distintas:

| Trabajo      | Forma                                                                                                        |
| ------------ | ------------------------------------------------------------------------------------------------------------ |
| Planificador | Cada minuto, alrededor de un segundo de trabajo.                                                             |
| Workers      | Carga **constante** las 24 horas (así se diseñó), casi todo el tiempo esperando la respuesta HTTP de la API. |
| Conciliación | Una vez por día; recorre el catálogo completo.                                                               |

El código ya corre de las dos maneras: como procesos de larga vida (los que usa Docker y la
prueba de punta a punta) y como handlers de Lambda (con tests unitarios; nunca desplegados).

Datos que pesan, verificados el 2026-12-01:

- Lambda cobra por duración, incluido el tiempo que la función pasa **esperando** una respuesta:
  US$ 0,0000166667 por GB-segundo en x86 y US$ 0,0000133334 en arm64, más US$ 0,20 por millón de
  invocaciones. Mismo precio en us-east-1 y sa-east-1.
- El límite de ejecuciones concurrentes de Lambda es de **1.000 por región y por cuenta,
  compartido** entre todas las funciones. La API interna corre en lambdas de **la misma cuenta
  y región**.
- Con una cola FIFO, Lambda escala hasta la cantidad de grupos activos o hasta la concurrencia
  máxima configurada (2 a 1.000), lo que sea menor.
- Fargate en us-east-1: US$ 0,04048 por vCPU-hora y US$ 0,004445 por GB-hora (x86). En sa-east-1,
  US$ 0,0696 y US$ 0,0076.
- EventBridge Scheduler entrega al menos una vez, con precisión de 60 segundos.

## Decisión

- **Workers: servicio de ECS en Fargate**, mínimo 2 tareas en zonas de disponibilidad distintas.
  Es el mismo proceso que ya pasa la prueba de punta a punta. Tamaño inicial de 0,5 vCPU y 1 GB
  por tarea, a confirmar con una prueba de carga.
- **Planificador: Lambda** con concurrencia reservada 1, disparada por EventBridge Scheduler
  cada minuto. Corre los tres pasos: planificar slots, reencolar reintentos, recuperar
  ejecuciones trabadas.
- **Conciliación: Lambda** agendada unos minutos después del cierre del día operativo.
- **API de operaciones:** la misma imagen como segundo servicio de ECS, detrás de un balanceador
  interno. Sin exposición a internet.

## Consecuencias

- Costo mensual de workers con 1M de consultas por día y 0,8 s de latencia media (supuesto):

  | Opción                               | us-east-1 | Cómo se calcula                               |
  | ------------------------------------ | --------- | --------------------------------------------- |
  | Fargate, 2 tareas de 0,5 vCPU y 1 GB | ≈ US$ 36  | 2 × 730 h × US$ 0,0247                        |
  | Lambda de 256 MB, x86                | ≈ US$ 119 | 30M × 0,9 s × 0,25 GB × precio + invocaciones |
  | Lambda de 256 MB, arm64              | ≈ US$ 96  | ídem                                          |

  La diferencia crece con la latencia de la API y con N, porque Lambda cobra la espera. En
  sa-east-1 Fargate sube a unos US$ 62 y Lambda no cambia.

- Los workers en Fargate **no consumen concurrencia de Lambda**. Con workers en Lambda, cada
  consulta ocuparía una ejecución nuestra más las de las dos lambdas de la API, todas del mismo
  cupo de 1.000.
- Fargate mantiene un pool de conexiones a la base. Con Lambda haría falta RDS Proxy (unos
  US$ 22 al mes para una instancia de 2 vCPU).
- El apagado ordenado del worker necesita hasta 55 s (timeout de llamada + espera de recepción +
  15 s). El `stopTimeout` del contenedor tiene que superar eso (60 s para el worker; el proceso
  loguea su presupuesto como `shutdownBudgetMs`, 55 s con los valores por defecto), o cada despliegue deja intentos
  interrumpidos. Si igual pasara, es seguro: el intento se recupera por reentrega.
- La cantidad de carriles (`tareas × WORKER_CONCURRENCY × WORKER_MAX_MESSAGES`) tiene que cubrir
  las llamadas que pueden estar en curso a la vez: la menor entre los proveedores con mensajes
  esperando y `llamadas por segundo × latencia / 0,7`. Si no, los workers pasan a ser el cuello
  de botella. Por defecto son 40 por tarea (4 ciclos de 10 mensajes).
- Los carriles también son el techo de llamadas simultáneas a la API interna, que comparte el cupo
  de Lambda. Con muchos proveedores chicos, más tareas no adelantan el día y amontonan llamadas.
- No hay escalado automático que valga la pena por profundidad de cola: una cola llena de un solo
  proveedor se atiende de a uno. Dos tareas son por disponibilidad, no por capacidad. Cuándo
  agregar tareas y cómo automatizarlo está en la sección 10 de `diseno.md`.
- El planificador puede dispararse dos veces o saltear un minuto. Lo cubren la marca condicional
  (ADR 0003) y la deduplicación.
- La conciliación de 1.000.000 de registros tardó 11 s en local. El máximo de una función Lambda
  es de 1.800 s; si N creciera hasta acercarse, la misma tarea corre como tarea de ECS con el
  CLI que ya existe.
- Hay dos formas de despliegue (imagen de contenedor y función) para un mismo código.

## Condiciones de aceptación

Esta decisión pasa a "aceptado" cuando se cumplan las cuatro:

1. La latencia real de la API por proveedor (etapa 1 del plan) confirma que la carga es
   constante y dominada por la espera; si fuera a ráfagas, se revisa a favor de Lambda.
2. Una prueba de carga en staging fija el tamaño de tarea y la cantidad de tareas, con los
   carriles disponibles por encima de los proveedores activos.
3. Un despliegue en medio de la carga no deja intentos interrumpidos: el `stopTimeout` del
   contenedor (60 s) supera el apagado ordenado del worker (`shutdownBudgetMs`, 55 s).
4. El planificador en Lambda, disparado cada minuto durante un día, no acumula atraso de más
   de un tick.

## Alternativas consideradas

- **Todo en Lambda, con la cola como origen de eventos.** Es la opción con menos piezas que
  operar, y el handler ya existe (procesa cada grupo en orden y devuelve `batchItemFailures`
  desde el primer mensaje no confirmado). La elegiría si el equipo no opera contenedores, si la
  carga fuera a ráfagas en lugar de constante, o si el estado fuera a DynamoDB (ADR 0011). Con
  carga pareja las 24 horas paga unas tres veces más y comparte el cupo de concurrencia con la
  API a la que llama.
- **Todo en Fargate, también el planificador.** El proceso existe y da ticks de 15 s en lugar de
  60 s. Mantiene una tarea encendida todo el día para un segundo de trabajo por minuto.
- **EKS o EC2.** Más superficie de operación para cuatro procesos chicos.
- **Step Functions como orquestador.** Ver ADR 0001 y 0003.
