# 0012 — API de operaciones interna, con un token compartido y errores RFC 7807

- Estado: aceptado (2026-12-01)

## Contexto

Operar el sistema exige ver y tocar cuatro cosas sin entrar a la base: el informe de un día, una
ejecución puntual, la salud de un proveedor y su pausa manual. La conciliación completa también
tiene que poder dispararse a mano si su agenda falla (ADR 0007).

Quienes la usan son pocas personas del equipo que opera el sistema y, eventualmente, un tablero
interno. No hay usuarios finales ni otros sistemas que dependan de su contrato.

Dos de sus operaciones cambian el comportamiento: pausar un proveedor detiene sus llamadas, y la
conciliación vence ejecuciones abiertas. Una ejecución puede devolver la respuesta de la API, que
puede contener datos de clientes.

## Decisión

- **Un proceso aparte** (`ops-api`), con la misma imagen que los workers y solo acceso a la base.
  Si se cae, el despacho sigue.
- **Solo en red interna.** En AWS, detrás de un balanceador interno; en Docker, publicado solo en
  `127.0.0.1`. Nunca expuesto a internet.
- **Un token bearer compartido**, comparado sobre su SHA-256 con `timingSafeEqual`. La
  autenticación corre en un hook `onRequest`, antes de validar y antes de resolver la ruta: una
  ruta desconocida también responde 401, así quien no tiene token no aprende qué existe.
- **Cerrado sin configuración.** Sin `OPS_API_KEY` todo responde 503 `OPS_API_DISABLED`, salvo
  `/health/live` y `/health/ready`. El token tiene al menos 16 caracteres.
- **Lectura barata separada de la escritura cara.** `GET /v1/reports/:date` es solo conteos;
  `POST /v1/reports/:date/reconcile` hace el recorrido completo y vence lo abierto.
- **Límites que acotan el daño.** Una pausa manual dura como máximo una semana y tiene que ser
  futura. El cuerpo de una ejecución se oculta salvo `?includeBody=true`. Los cuerpos de pedido
  tienen un máximo de 4 KB.
- **Errores en `application/problem+json`** (RFC 7807) con un `code` estable, un mapa cerrado de
  código a status y el id de correlación. Lo inesperado responde 500 sin detalles internos y se
  registra completo.
- **Respuestas exitosas sin envoltorio**: el recurso tal cual.

## Consecuencias

- No hay roles: quien tiene el token puede pausar cualquier proveedor. Para un equipo chico en red
  interna alcanza; con más operadores hace falta identidad por persona.
- Rotar el token es cambiar un secreto y reiniciar el proceso.
- Lo que cambia el comportamiento (pausas) queda en la salud del proveedor con su motivo
  `manual`, pero no queda registrado quién lo hizo.
- Una dependencia caída responde 500 genérico, no 503 con el nombre de la dependencia;
  `/health/ready` es el lugar para diagnosticarla.

## Condiciones de revisión

Se revisa si la usan más de unas pocas personas, si un sistema externo empieza a depender de su
contrato o si hace falta auditar quién pausó qué.

## Alternativas consideradas

- **Sin API: operar con el CLI y SQL.** Funciona para conciliar, pero pausar un proveedor
  escribiendo en la base saltea la validación y la versión de la salud del proveedor.
- **Identidad por persona (IAM o un proveedor de identidad).** Es lo correcto con más operadores;
  hoy suma un servicio sin un problema que lo justifique.
- **API Gateway con autorizador.** Agrega límites de tiempo de integración y otra pieza para
  cuatro rutas internas.
- **Envoltorio `{ data, meta }` en las respuestas exitosas.** Sin clientes que lo necesiten, es
  forma sin uso.
