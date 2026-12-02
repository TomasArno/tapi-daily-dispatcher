# 0006. Clasificación de errores en una función pura, con alcance de registro o de proveedor

- Estado: aceptado (2026-11-30)

## Contexto

El enunciado pide "manejar errores (algunos retryables y otros no)". La regla habitual, "5xx se
reintenta, 4xx no", ignora algo que acá pesa: con una sola llamada a la vez por proveedor, muchos errores no
hablan del registro sino del proveedor.

- Un `429` dice que el proveedor está saturado. Reintentar ese registro y seguir con el siguiente es
  insistir.
- Un `401` casi nunca es culpa del registro: es una credencial vencida. Tratarlo como non-retryable
  marcaría como fallidos, en minutos, todos los registros de ese proveedor.
- Un timeout no dice si la API terminó o no.

## Decisión

Una única función pura, `classifyOutcome`, con una tabla documentada (especificación, sección 5) y
un test por fila. Para cada resultado devuelve tres cosas:

1. **Clase:** `success`, `retryable` o `non_retryable`.
2. **Alcance:** `registro` o `proveedor`.
3. **Efecto sobre la salud del proveedor** (pausas, cooldown y circuit breaker).

| Resultado                               | Clase         | Alcance   |
| --------------------------------------- | ------------- | --------- |
| 2xx                                     | éxito         | —         |
| 400, 404, 409, 422 y demás 4xx; 3xx     | non-retryable | registro  |
| 401, 403                                | retryable     | proveedor |
| 429, 503 (respetando `Retry-After`)     | retryable     | proveedor |
| 408, 425, 500 y demás 5xx, error de red | retryable     | registro  |
| 502, 504: resultado desconocido         | retryable     | registro  |
| timeout                                 | retryable     | registro  |
| respuesta 2xx que supera el límite      | non-retryable | registro  |
| request inválido: endpoint o headers    | non-retryable | registro  |

- Un error de alcance proveedor **pausa al proveedor**. Mientras dura la pausa no se consumen
  intentos de ningún registro.
- Los errores de alcance registro alimentan un **circuit breaker** por proveedor: se abre tras
  `BREAKER_FAILURE_THRESHOLD` fallas seguidas, con tiempo de apertura que se duplica. No tiene
  estado "medio abierto" propio: al vencer la pausa, la siguiente llamada es la prueba, y es una
  sola porque el proveedor tiene una sola llamada a la vez.
- El timeout cuenta para el circuit breaker y además pone al proveedor en cooldown (ADR 0004).
- **502 y 504 son un resultado desconocido.** Si delante de las lambdas hay un API Gateway, su
  timeout de integración (29 s por defecto en una API REST, 30 s como máximo en una API HTTP) corta
  antes que el nuestro y responde 504 mientras las lambdas siguen con el proveedor. Un 502 tampoco
  dice si la llamada al proveedor terminó. Los dos se tratan como un timeout propio: retryables,
  cuentan para el circuit breaker y ponen al proveedor en cooldown hasta
  `inicio de la llamada + DOWNSTREAM_MAX_DURATION_MS`. Si solo contaran para el circuit breaker, el
  intento siguiente podría salir con la llamada anterior todavía viva. El 500, el 503 y los demás
  5xx no ponen al proveedor en cooldown: el 500 cuenta para el circuit breaker y el 503 pausa como
  un 429.
- **Un request que no se puede armar es `invalid_request`.** Un `endpoint` fuera del origen o del
  prefijo de ruta de la URL base, o unos headers que no se pueden construir con los valores del
  registro (motivo `invalid request headers`), terminan la ejecución como `failed` sin tocar el
  salud del proveedor: no se envió nada.
- Los adapters traducen; no deciden. El cliente HTTP devuelve un `CallOutcome` y nunca lanza por un
  error esperable.

## Consecuencias

- Una caída de un proveedor no quema los 5 intentos de cada uno de sus registros.
- Cambiar la política es cambiar una función y su tabla; el compilador avisa si un `switch` queda
  sin cubrir un caso nuevo.
- La tabla es un **supuesto sobre la API interna** que hay que validar con sus dueños: no se conoce
  qué códigos devuelve ni si manda `Retry-After`.
- Riesgo asumido: si un `401` o `403` resultara ser de un registro puntual (un permiso por recurso),
  ese registro pausaría una y otra vez a todo su proveedor, con pausas crecientes hasta una hora. Se
  vería en la salud del proveedor y en el atraso de la cola, pero no se corrige solo.
- La política es una sola para todos los proveedores. Una tabla por proveedor no está construida.
- Un 409 se toma como non-retryable. Si la API responde 409 a una `Idempotency-Key` repetida (un
  intento anterior llegó y su resultado se perdió), la ejecución termina `failed` aunque la consulta
  haya salido bien. Depende de qué haga la API con la clave repetida; es una pregunta abierta para
  su equipo.

## Alternativas consideradas

- **Reintentar todo N veces.** Gasta el día en errores que nunca van a pasar (`400`, `404`) y
  castiga a un proveedor que pidió espera.
- **Clasificar en el cliente HTTP.** La política queda repartida entre adapters y deja de poder
  probarse sin red.
- **Excepciones por tipo de error.** Nada obliga a manejarlas todas. Con una unión discriminada y
  `switch` exhaustivo, olvidarse de un caso no compila.
- **`401`/`403` como non-retryable.** Es lo que dice el estándar leído al pie de la letra, y
  convierte una credencial vencida en cientos de miles de ejecuciones fallidas.
