# 0004. Exclusión por proveedor: message group más lease con vencimiento

- Estado: aceptado (2026-11-30)

## Contexto

El requisito más duro del enunciado es "evitar concurrencia hacia un mismo proveedor". Se interpreta
como invariante (I1): nunca dos llamadas in-flight al mismo proveedor, ni siquiera durante una
falla.

Una cola FIFO con el proveedor como message group ya entrega un mensaje por message group a la vez,
pero deja de proteger en tres situaciones:

1. El procesamiento tarda más que el visibility timeout del mensaje: el mensaje se reentrega
   mientras la primera llamada sigue en curso.
2. La llamada hace timeout de nuestro lado, o un gateway delante de la API corta con 502 o 504, y
   las lambdas de la API siguen trabajando.
3. Un error de configuración, una segunda cola o una herramienta de operación reinyecta mensajes.

Un candado solo (sin message groups) protege, pero convierte a los workers en competidores: reciben
mensajes de un proveedor ocupado, no pueden procesarlos y los devuelven, lo que infla el receive
count y empuja mensajes sanos a la dead-letter queue (DLQ).

## Decisión

Dos barreras independientes. Cualquiera de las dos sola alcanza en operación normal; la segunda
cubre las fallas de la primera.

- **Message group = proveedor.** Ordena y evita la competencia entre workers.
- **Lease por proveedor con vencimiento**, en la base. Adquirirlo es una única sentencia
  atómica; solo el dueño lo suelta; uno vencido se puede volver a tomar. Se suelta siempre, en
  `finally`.
- **Regla de tiempos, validada al arrancar:**
  `timeout de llamada + 5 s ≤ vencimiento del lease ≤ visibility timeout del mensaje`. Por defecto
  30 s, 45 s y 180 s. Si no se cumple, el proceso no levanta.
- **Falla cerrada.** Sin base no hay lease, y sin lease no hay llamada.
- **Cooldown tras un timeout o un resultado desconocido.** Tras un timeout propio, un 502 o un 504,
  el proveedor queda bloqueado (`timeout_cooldown`) hasta
  `inicio de la llamada + DOWNSTREAM_MAX_DURATION_MS`, para que la llamada que quedó viva del otro
  lado termine antes de mandar la siguiente. El valor por defecto es 60 s y el startup falla si no
  es mayor que `REQUEST_TIMEOUT_MS`: con los dos en 30 s, el bloqueo terminaría casi cuando se
  detecta el timeout.
- **Cooldown tras un intento interrumpido.** Cuando un intento quedó abierto (el worker murió o se
  colgó) y se cierra como interrumpido, nadie sabe si la llamada salió ni cuándo. El proveedor
  descansa hasta
  `inicio del intento + (LEASE_TTL_MS − REQUEST_TIMEOUT_MS) + DOWNSTREAM_MAX_DURATION_MS`, 75 s con
  los valores por defecto: es el último momento en que esa llamada podría seguir viva. No cuenta
  como falla para el circuit breaker, pero el intento se gasta. Lo aplican la redelivery con el
  lease vencido y la recuperación de intentos abiertos. Con 180 s de visibility timeout, la redelivery después de una
  caída llega cuando ese plazo ya pasó; el descanso importa cuando el mensaje vuelve antes, después
  de retener el mensaje por un lease vigente o con un visibility timeout menor que 75 s.
- **Control del lease antes de llamar, en dos puntos.** Antes de abrir el intento, si al lease le
  queda menos que `REQUEST_TIMEOUT_MS`, el mensaje se retiene como conflicto de lease y no se
  abre ningún intento. Con el intento ya abierto, justo antes de enviar, se vuelve a mirar: si el
  guardado se comió el margen, el intento se cierra como `interrupted`, se agenda el retry y se hace
  ack del mensaje con resultado `lease_expiring`. No hay cooldown, porque no se envió nada, pero el
  intento se gasta.
- **Soltar el lease nunca frena el ack.** Si falla, queda un aviso en el log y el lease vence solo.
- **Retener el mensaje bloquea a todo el proveedor a propósito.** Dejar invisible la cabeza del message group
  frena los mensajes que vienen detrás, que es lo que se quiere cuando el proveedor está pausado u
  ocupado.

## Consecuencias

- La capacidad por proveedor queda atada a su latencia: `registros × latencia ≤ 86.400 s`. No es un
  límite del sistema sino del requisito; `pnpm feasibility` lo calcula por proveedor.
- **Límite conocido.** Un lease no es un candado perfecto. Puede haber dos llamadas si un worker se
  congela entre el control previo al envío y el envío, o dentro de la llamada, durante más que lo
  que le queda al lease. Con el worker como proceso de larga vida, el congelamiento tiene que
  superar además el visibility timeout del mensaje (180 s por defecto) para que otro worker llegue a
  llamar: mientras el mensaje sigue invisible, el message group no entrega otro mensaje de ese
  proveedor aunque el lease haya vencido.
  - Sin la barrera FIFO alcanza con superar lo que le queda al lease: con el worker en Lambda y
    batches de varios mensajes, o con el visibility timeout igual al lease, que es como lo reproduce
    `pnpm simulate -- --preset known-limit-freeze` ("known limit demonstrated (I1 violated as
    expected)").
  - La solución completa es un _fencing token_ que el recurso protegido valide, y la API interna no
    lo hace. Queda como pedido al equipo dueño de la API (etapa 1 del plan).
- El vencimiento del lease se compara con el reloj del worker, no con el de la base. Un desfase
  entre máquinas consume margen. En AWS el desfase esperable es de milisegundos; si eso cambiara, la
  comparación se pasa a `now()` de la base.
- El lease cubre solo a este sistema. Si otro servicio llama a la misma API para el mismo proveedor,
  no lo ve.
- Concurrencia mayor a 1 para un proveedor que la admita no está construida. El gancho previsto es
  `groupKey = proveedor#carril` con un lease por carril.

## Alternativas consideradas

- **Solo el message group.** Falla en los tres casos del contexto. Es la solución habitual y la que
  el simulador rompe primero.
- **Solo el lease, con cola estándar.** Correcta pero ruidosa, como se explica arriba.
- **Una cola por proveedor.** No resuelve la redelivery por visibility timeout vencido, y obliga a
  crear y borrar colas y consumidores cuando cambia la lista de proveedores.
- **Una función Lambda por proveedor con reserved concurrency 1.** Misma debilidad ante el timeout
  aguas abajo, más un deploy por proveedor.
- **Advisory locks de sesión en Postgres.** Se liberan solos si el worker muere, lo cual es cómodo,
  pero quedan atados a la conexión que los tomó y no cubren la llamada que sigue viva del lado de la API.
- **Redis con Redlock.** Otro servicio que operar y el mismo problema de fondo: sin fencing no hay
  exclusión perfecta.
