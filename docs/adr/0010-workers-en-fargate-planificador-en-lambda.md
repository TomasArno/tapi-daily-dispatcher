# 0010. Cómputo: workers en ECS Fargate; planner y reconciler en Lambda

- Estado: propuesto (2026-12-01)

## Contexto

Hay tres trabajos con formas distintas:

| Trabajo    | Forma                                                                                                       |
| ---------- | ----------------------------------------------------------------------------------------------------------- |
| Planner    | Cada minuto, alrededor de un segundo de trabajo.                                                            |
| Workers    | Carga **constante** todo el día (así se diseñó), casi todo el tiempo esperando la respuesta HTTP de la API. |
| Reconciler | Una vez por día; recorre el catálogo completo.                                                              |

El código ya corre de las dos maneras: como procesos de larga vida (los que usa Docker y el test
e2e) y como handlers de Lambda (con tests unitarios; nunca deployados).

Datos que pesan, verificados el 2026-12-01:

- Lambda cobra por duración, incluido el tiempo que la función pasa **esperando** una respuesta: US$
  0,0000166667 por GB-segundo en x86 y US$ 0,0000133334 en arm64, más US$ 0,20 por millón de
  invocaciones. Mismo precio en us-east-1 y sa-east-1.
- El límite de ejecuciones concurrentes de Lambda es de **1.000 por región y por cuenta** por
  defecto (se puede pedir más), **compartido** entre todas las funciones. La API interna corre en
  lambdas de **la misma cuenta y región**.
- Con una cola FIFO, Lambda escala hasta la cantidad de message groups activos o hasta la
  concurrencia máxima configurada (2 a 1.000), lo que sea menor.
- Fargate en us-east-1: US$ 0,04048 por vCPU-hora y US$ 0,004445 por GB-hora (x86). En sa-east-1,
  US$ 0,0696 y US$ 0,0076.
- EventBridge Scheduler entrega at-least-once, con precisión de 60 segundos.

## Decisión

- **Workers: servicio de ECS en Fargate**, mínimo 2 tasks en AZ distintas. Es el mismo proceso que
  ya pasa el test e2e. Tamaño inicial de 0,5 vCPU y 1 GB por task, a confirmar con un load test.
- **Planner: Lambda** con reserved concurrency 1, disparada por EventBridge Scheduler cada minuto.
  Corre los tres pasos: planificar slots, reencolar los reintentos vencidos y cerrar los intentos que quedaron abiertos.
- **Reconciler: Lambda** agendada unos minutos después del cierre del día operativo.

## Consecuencias

- Costo mensual de workers con 1M de consultas por día y 0,8 s de latencia media (supuesto):

  | Opción                              | us-east-1 | Cómo se calcula                               |
  | ----------------------------------- | --------- | --------------------------------------------- |
  | Fargate, 2 tasks de 0,5 vCPU y 1 GB | ≈ US$ 36  | 2 × 730 h × US$ 0,0247                        |
  | Lambda de 256 MB, x86               | ≈ US$ 119 | 30M × 0,9 s × 0,25 GB × precio + invocaciones |
  | Lambda de 256 MB, arm64             | ≈ US$ 96  | ídem                                          |

  La diferencia crece con la latencia de la API y con N, porque Lambda cobra la espera. En sa-east-1
  Fargate sube a unos US$ 62 y Lambda no cambia.

- Los workers en Fargate **no consumen concurrencia de Lambda**. Con workers en Lambda, cada
  consulta ocuparía una ejecución nuestra más las de las dos lambdas de la API, todas de la misma
  quota de 1.000.
- **Conexiones a la base, sin RDS Proxy.** Cada task de worker tiene su propio pool acotado, y el
  planner y el reconciler abren como mucho 2 conexiones cada uno. El total es chico y conocido, así
  que RDS Proxy no hace falta. Entra si el worker pasa a Lambda: cada invocación abre sus
  conexiones y el total puede superar lo que admite la base (RDS Proxy cuesta unos US$ 22 al mes
  para una instancia de 2 vCPU).
- **Worker en Lambda, si se eligiera.** Con una cola FIFO un batch puede traer hasta 10 mensajes del
  mismo proveedor, procesados uno detrás de otro, y el visibility timeout corre para todo el batch
  desde que se recibe. Antes de cada registro el handler revisa si queda tiempo para una llamada
  más. Si no queda, devuelve el resto a la cola para que lo tome otra invocación, así ningún mensaje
  vuelve a la cola mientras la invocación sigue llamando. Cada devolución suma un receive y acerca
  el mensaje a la dead-letter queue (DLQ), así que conviene un batch de 1.
- El graceful shutdown del worker tarda hasta 55 s, lo mismo con 1 mensaje en curso que con 40,
  porque terminan en paralelo. ECS tiene que esperar más que eso antes de matar la task, o cada
  deploy deja intentos interrumpidos. Si igual pasara, es seguro: el intento se recupera por
  redelivery.
- Cada task procesa hasta `WORKER_CONCURRENCY` mensajes en paralelo, uno por proveedor (16 por
  defecto, entre 1 y 40). Cada uno es un carril independiente: espera un mensaje, lo procesa y le
  hace ack, y una llamada lenta ocupa solo su carril. La cantidad de carriles
  (`tasks × WORKER_CONCURRENCY`) se compara con dos números:
  - el volumen: `llamadas por segundo × costo por llamada / 0,7`, unos 15 carriles con 1M de registros
    y 0,9 s por llamada;
  - los proveedores que pueden tener mensajes a la vez, uno por carril: 50 en el ejemplo
    (`pnpm feasibility` pide 55, pero con un carril por proveedor se usan como mucho 50).

  Dos tasks dan 32 carriles: cubren el volumen con margen, y si los 50 proveedores tienen un mensaje al
  mismo tiempo, algunos esperan a que se libere un carril. Para que ninguno espere hacen falta 4
  tasks, o 2 con `WORKER_CONCURRENCY` en 25.

- Los carriles también son el techo de llamadas simultáneas a la API interna, que comparte la quota de
  Lambda. Con muchos proveedores chicos, más tasks no adelantan el día y amontonan llamadas.
- No hay escalado automático que valga la pena por profundidad de cola: una cola llena de un solo
  proveedor se atiende de a uno. El mínimo de dos tasks es por disponibilidad. Cuándo agregar tasks
  y cómo automatizarlo está en la [sección 5 de `diseno.md`](../diseno.md#cuándo-agregar-tasks).
- El planner puede dispararse dos veces o saltear un minuto. Lo cubren el conditional write sobre la
  marca de avance del planner (ADR 0003) y la dedup.
- La conciliación de 1.000.000 de registros tardó 11 s en local. El máximo de una función Lambda es
  de 1.800 s; si N creciera hasta acercarse, la misma tarea corre como task de ECS con el CLI que ya
  existe. Con 100M serían unos 18 minutos, más de la mitad de ese máximo.
- Hay dos formas de deploy (imagen de container y función) para un mismo código.

## Condiciones de aceptación

Esta decisión pasa a "aceptado" cuando se cumplan las cuatro:

1. La latencia real de la API por proveedor (etapa 1 del plan) confirma que la carga es constante y
   dominada por la espera; si fuera a ráfagas, se revisa a favor de Lambda.
2. Un load test en staging fija el tamaño de task y la cantidad de tasks, con los carriles disponibles
   por encima de los proveedores activos.
3. Un deploy en medio de la carga no deja intentos interrumpidos: ECS espera más que el graceful
   shutdown del worker (55 s).
4. El planner en Lambda, disparado cada minuto durante un día, no acumula atraso de más de un tick.

## Alternativas consideradas

- **Todo en Lambda, con la cola como origen de eventos.** Es la opción con menos piezas que operar,
  y el handler ya existe (procesa cada message group en orden y devuelve `batchItemFailures` desde
  el primer mensaje sin ack). La elegiría si el equipo no opera containers, si la carga fuera a
  ráfagas en lugar de constante, o si el estado fuera a DynamoDB (ADR 0011). Con carga pareja las 24
  horas paga unas tres veces más y comparte la quota de concurrencia con la API a la que llama.
- **Todo en Fargate, también el planner.** El proceso existe y da ticks de 15 s en lugar de 60 s.
  Mantiene una task encendida todo el día para un segundo de trabajo por minuto.
- **EKS o EC2.** Más superficie de operación para cuatro procesos chicos.
- **Step Functions como orquestador.** Ver ADR 0001 y 0003.
