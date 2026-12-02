# Entregable 4: plan de desarrollo

[Índice de la entrega](../README.md) · [1. Diagrama de arquitectura](1-diagrama-de-arquitectura.md) ·
[2. Justificación de las decisiones](2-justificacion-de-decisiones.md) ·
[3. Ciclo de vida de desarrollo](3-ciclo-de-vida-de-desarrollo.md)

## 1. Orden de las etapas

```mermaid
flowchart LR
  E1["Etapa 1<br/>Datos y acuerdos<br/>con la API"] --> M["Ports estables y<br/>respuestas de la API"]
  E2["Etapa 2<br/>Núcleo"] --> M
  M --> E3["Etapa 3<br/>Reintentos, pausas<br/>y cierre del día"]
  M --> E4["Etapa 4<br/>Infraestructura<br/>y staging"]
  E3 --> E5["Etapa 5<br/>Carga y fallas"]
  E4 --> E5
  E5 --> E6["Etapa 6<br/>Un proveedor"]
  E6 --> E7["Etapa 7<br/>Resto de proveedores"]
  E7 --> E8["Etapa 8<br/>Evolución"]
```

Las etapas 1 y 2 corren en paralelo, y también las etapas 3 y 4.

## 2. Etapas

### Etapa 1. Datos y acuerdos con la API

No construye componentes. Resuelve lo que los condiciona:

- Medición por proveedor: registros, latencia y ritmo de altas. Con esos datos se calcula si cada
  proveedor entra en el día y cuántos mensajes junta la cola frente a la ventana de 120.000 de SQS
  FIFO. Si la cola proyectada pasa de 50.000 mensajes, el admission control entra en la etapa 4.
- Respuestas del equipo de la API a los [supuestos S1 a S10](../diseno.md#sobre-la-api-interna):
  autenticación, timeouts, si es síncrona, qué hace con una `Idempotency-Key` repetida, qué códigos
  devuelve, si puede validar un _fencing token_ y cuántas llamadas simultáneas acepta.
- Índice de slots sobre la tabla de registros. Lo crea el dueño de la tabla, porque en Postgres
  solo el dueño puede crearle un índice ([diseño, sección 6.3](../diseno.md#63-seguridad)).
- Retención de resultados, que decide el negocio.
- Umbral de `unprocessed` en el informe del día, fijado con el ritmo de altas.

### Etapa 2. Núcleo

- Migrator y esquema propio, con migraciones solo hacia adelante.
- Ejecución: máquina de estados y escritura con optimistic locking.
- Planner: slots por hash con rotación diaria y marca de avance.
- Worker: carriles, un message group por proveedor y lease del proveedor.
- Cliente HTTP: timeout, `Idempotency-Key` y clasificación de errores con alcance.
- Ports con su adapter en memoria, su adapter real (Postgres y un emulador de SQS) y contract tests.
- Simulador determinista, con los invariantes I1 a I6 como chequeos.

### Etapa 3. Reintentos, pausas y cierre del día

- Ejecución: backoff guardado en la ejecución y ejecuciones pospuestas.
- Planner: reencola los reintentos vencidos y cierra los intentos que quedaron abiertos.
- Salud del proveedor: pausa ante 429, 503, 401 y 403; cooldown tras un timeout, un 502 o un 504;
  circuit breaker.
- Worker: retiene o pospone los mensajes de un proveedor pausado; startup y graceful shutdown.
- Reconciler: vencimiento al cierre del día e informe del día.
- Métricas, logs y la definición de cada alarma: fuente, umbral y qué hacer.

### Etapa 4. Infraestructura y staging

- Infraestructura como código: red, RDS PostgreSQL, SQS FIFO con su DLQ, ECS Fargate, Lambda,
  EventBridge Scheduler, Secrets Manager y alarmas de CloudWatch.
- Cliente HTTP: autenticación ante la API.
- Adapter de S3 para las respuestas de más de 256 KiB.
- Particionado y retención de las ejecuciones.
- Planner: no encola mensajes de proveedores pausados, y el informe del día cuenta esos registros
  aparte, sin sumarlos a `missing` ni a `unprocessed`.
- Planner: admission control, si la etapa 1 lo pidió.
- Staging con un mock de la API interna.

### Etapa 5. Carga y fallas

- Load test con 1 millón de registros contra el mock de la API en staging.
- Fallas inyectadas: tasks que mueren, un deploy en medio de la carga, failover de la base, un
  proveedor caído y un proveedor saturado contra la ventana de 120.000.
- Tamaños de instancia ajustados con lo medido.

### Etapa 6. Un proveedor

- Producción con un proveedor: el planner lee una copia del catálogo con solo sus registros.
- Alarmas activas e informe del día revisado a mano contra los
  [objetivos operativos](../diseno.md#objetivos-operativos).

### Etapa 7. Resto de proveedores

- Los demás proveedores, por tandas, sumados a la copia del catálogo. Al final el planner lee la
  tabla real.
- Guía de operación por alarma.

### Etapa 8. Evolución

Cada punto entra cuando se cumple su disparador:

- Más de un carril por proveedor, si la API confirma que un proveedor tolera más de una llamada
  (S1) y su finalización queda por debajo del 99 %.
- Calendario de días hábiles o por país, si el negocio lo pide (S17 y S18).
- _Fencing token_, si la API acepta validarlo.
- Admission control, si no entró en la etapa 4 y la cola pasa de 50.000 mensajes visibles.
