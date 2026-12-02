# 0006 — Clasificación de errores en una función pura, con alcance de registro o de proveedor

- Estado: aceptado (2026-11-30)

## Contexto

El enunciado pide "manejar errores (algunos reintentables y otros no)". La regla habitual, "5xx
se reintenta, 4xx no", ignora algo que acá pesa: con un solo carril por proveedor, muchos
errores no hablan del registro sino del proveedor.

- Un `429` dice que el proveedor está saturado. Reintentar ese registro y seguir con el
  siguiente es insistir.
- Un `401` casi nunca es culpa del registro: es una credencial vencida. Tratarlo como "no
  reintentable" marcaría como fallidos, en minutos, todos los registros de ese proveedor.
- Un timeout no dice si la API terminó o no.

## Decisión

Una única función pura, `classifyOutcome`, con una tabla documentada (especificación, sección 5)
y un test por fila. Para cada resultado devuelve tres cosas:

1. **Clase:** `success`, `retryable` o `non_retryable`.
2. **Alcance:** `registro` o `proveedor`.
3. **Efecto sobre la salud del proveedor.**

| Resultado                                           | Clase           | Alcance   |
| --------------------------------------------------- | --------------- | --------- |
| 2xx                                                 | éxito           | —         |
| 400, 404, 409, 422 y demás 4xx; 3xx                 | no reintentable | registro  |
| 401, 403                                            | reintentable    | proveedor |
| 429, 503 (respetando `Retry-After`)                 | reintentable    | proveedor |
| 408, 425, 500, 502, 504, error de red               | reintentable    | registro  |
| timeout                                             | reintentable    | registro  |
| respuesta 2xx que supera el tope, endpoint inválido | no reintentable | registro  |

- Un error de alcance proveedor **pausa al proveedor**. Mientras dura la pausa no se consumen
  intentos de ningún registro.
- Los errores de alcance registro alimentan un **cortacircuito** por proveedor: se abre tras
  `BREAKER_FAILURE_THRESHOLD` fallas seguidas, con tiempo de apertura que se duplica. No tiene
  estado "medio abierto" propio: al vencer la pausa, la siguiente llamada es la prueba, y es una
  sola porque el proveedor tiene un carril.
- El timeout cuenta para el cortacircuito y además enfría al proveedor (ADR 0004).
- Los adaptadores traducen; no deciden. El cliente HTTP devuelve un `CallOutcome` y nunca lanza
  por un error esperable.

## Consecuencias

- Una caída de un proveedor no quema los 5 intentos de cada uno de sus registros.
- Cambiar la política es cambiar una función y su tabla; el compilador avisa si un `switch`
  queda sin cubrir un caso nuevo.
- La tabla es un **supuesto sobre la API interna** que hay que validar con sus dueños: no se
  conoce qué códigos devuelve ni si manda `Retry-After`.
- Riesgo asumido: si un `401` o `403` resultara ser de un registro puntual (un permiso por
  recurso), ese registro pausaría una y otra vez a todo su proveedor, con pausas crecientes
  hasta una hora. Se vería en la salud del proveedor y en el atraso de la cola, pero no se
  corrige solo.
- La política es una sola para todos los proveedores. Una tabla por proveedor no está construida.

## Alternativas consideradas

- **Reintentar todo N veces.** Gasta el día en errores que nunca van a pasar (`400`, `404`) y
  castiga a un proveedor que pidió espera.
- **Clasificar en el cliente HTTP.** La política queda repartida entre adaptadores y deja de
  poder probarse sin red.
- **Excepciones por tipo de error.** Nada obliga a manejarlas todas. Con una unión discriminada
  y `switch` exhaustivo, olvidarse de un caso no compila.
- **`401`/`403` como no reintentables.** Es lo que dice el estándar leído al pie de la letra, y
  convierte una credencial vencida en cientos de miles de ejecuciones fallidas.
