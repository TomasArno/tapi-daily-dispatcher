# 0004 — Exclusión por proveedor: grupo FIFO más lease con vencimiento

- Estado: aceptado (2026-11-30)

## Contexto

El requisito más duro del enunciado es "evitar concurrencia hacia un mismo proveedor". Se
interpreta como invariante (I1): nunca dos llamadas en vuelo al mismo proveedor, ni siquiera
durante una falla.

Una cola FIFO con el proveedor como grupo ya entrega un mensaje por grupo a la vez, pero deja de
proteger en tres situaciones:

1. El procesamiento tarda más que la visibilidad del mensaje: el mensaje se reentrega mientras
   la primera llamada sigue en curso.
2. La llamada hace timeout de nuestro lado y las lambdas de la API siguen trabajando.
3. Un error de configuración, una segunda cola o una herramienta de operación reinyecta mensajes.

Un candado solo (sin grupos) protege, pero convierte a los workers en competidores: reciben
mensajes de un proveedor ocupado, no pueden procesarlos y los devuelven, lo que infla el contador
de recepciones y empuja mensajes sanos a la cola de descartados.

## Decisión

Dos barreras independientes. Cualquiera de las dos sola alcanza en operación normal; la segunda
cubre las fallas de la primera.

- **Grupo FIFO = proveedor.** Ordena y evita la competencia entre workers.
- **Lease por proveedor con vencimiento**, en el almacén de estado. Adquirirlo es una única
  sentencia atómica; solo el dueño lo suelta; uno vencido se puede volver a tomar. Se suelta
  siempre, en `finally`.
- **Regla de tiempos, validada al arrancar:**
  `timeout de llamada + 5 s ≤ vencimiento del lease ≤ visibilidad del mensaje`. Por defecto
  30 s, 45 s y 180 s. Si no se cumple, el proceso no levanta.
- **Falla cerrada.** Sin almacén de estado no hay lease, y sin lease no hay llamada.
- **Enfriamiento tras un timeout.** El proveedor queda bloqueado hasta
  `inicio de la llamada + DOWNSTREAM_MAX_DURATION_MS`, para que la llamada que quedó viva del
  otro lado termine antes de mandar la siguiente.
- **`hold` bloquea a todo el proveedor a propósito.** Dejar invisible la cabeza del grupo frena
  los mensajes que vienen detrás, que es lo que se quiere cuando el proveedor está pausado u
  ocupado.

## Consecuencias

- La capacidad por proveedor queda atada a su latencia: `registros × latencia ≤ 86.400 s`. No es
  un límite del sistema sino del requisito; `pnpm feasibility` lo calcula por proveedor.
- **Límite conocido.** Un lease no es un candado perfecto. Si un worker se congela después de
  adquirirlo y antes de enviar, durante más que el margen (15 s por defecto), puede llamar con
  el lease vencido mientras otro worker ya llama. La solución completa es un _fencing token_ que
  el recurso protegido valide, y la API interna no lo hace. El margen se configura, el caso se
  reproduce con `pnpm simulate -- --preset known-limit-freeze` y queda como pedido al equipo
  dueño de la API.
- El vencimiento del lease se compara con el reloj del worker, no con el de la base. Un desfase
  entre máquinas consume margen. En AWS el desfase esperable es de milisegundos; si eso
  cambiara, la comparación se pasa a `now()` de la base.
- El lease cubre solo a este sistema. Si otro servicio llama a la misma API para el mismo
  proveedor, no lo ve.
- Concurrencia mayor a 1 para un proveedor que la admita no está construida. El gancho previsto
  es `groupKey = proveedor#carril` con un lease por carril.

## Alternativas consideradas

- **Solo el grupo FIFO.** Falla en los tres casos del contexto. Es la solución habitual y la que
  el simulador rompe primero.
- **Solo el lease, con cola estándar.** Correcta pero ruidosa, como se explica arriba.
- **Una cola por proveedor.** No resuelve la reentrega por visibilidad vencida, y obliga a crear
  y borrar colas y consumidores cuando cambia la lista de proveedores.
- **Una función Lambda por proveedor con concurrencia reservada 1.** Misma debilidad ante el
  timeout aguas abajo, más un despliegue por proveedor.
- **Advisory locks de sesión en Postgres.** Se liberan solos si el worker muere, lo cual es
  cómodo, pero quedan atados a la conexión (incompatibles con un pool en modo transacción o con
  RDS Proxy) y no cubren la llamada que sigue viva del lado de la API.
- **Redis con Redlock.** Otro servicio que operar y el mismo problema de fondo: sin fencing no
  hay exclusión perfecta.
