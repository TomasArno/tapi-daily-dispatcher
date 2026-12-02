# Despachador diario de consultas: documento de diseño

Base común de los cuatro entregables ([índice](README.md)): problema, requisitos, supuestos,
casos borde, capacidad, operación, seguridad y límites.

El detalle exacto del comportamiento está en la [especificación](especificacion.md), las decisiones
una por una en los [ADR](adr/README.md) y las reglas del repositorio en
[reglas-de-arquitectura.md](reglas-de-arquitectura.md).

## 1. Contexto y resumen

### Contexto de negocio (hipótesis)

El enunciado no dice para qué sirven las consultas. Estas son las hipótesis con las que se
leyeron los requisitos; las preguntas para confirmarlas están en la [sección 3](#3-supuestos-y-preguntas-abiertas).

- Cada registro representa algo que hay que mantener al día contra un proveedor externo, por
  ejemplo el estado de una cuenta, una deuda o un trámite. Una consulta por día alcanza para esa
  frescura y más consultas no agregan valor.
- La consulta pasa por una API interna que a su vez llama al proveedor. Varios proveedores son
  sistemas que no toleran requests simultáneos: sesiones únicas, bloqueos por usuario, límites
  contractuales o sistemas viejos que se degradan con concurrencia.
- Por eso "evitar concurrencia" se toma como regla dura y "distribuidas a lo largo del día" como
  una forma de no castigar a nadie con ráfagas.

De ahí salen dos consecuencias para el diseño: cada proveedor es un único carril, con una sola llamada en curso a la vez ([sección 4.1 de la justificación de decisiones](entregables/2-justificacion-de-decisiones.md#41-por-qué-el-message-group-no-alcanza)),
y cuando el carril de un proveedor no alcanza para el día, lo que queda se informa en vez de
apurarse ([sección 4.4 de la justificación de decisiones](entregables/2-justificacion-de-decisiones.md#44-cómo-se-sabe-que-no-se-perdió-nada) y [sección 5](#5-capacidad-y-escala)).

### Resumen

Una tabla existente tiene 1.000.000 de registros `(id, proveedor, endpoint, body)`. Hay que hacer
una consulta por registro por día a una API interna, repartidas en el día, guardar el resultado,
distinguir errores retryable y **no llamar nunca dos veces a la vez al mismo proveedor**.

Ese último requisito es el que define el diseño. Cada proveedor es un único carril, y de ahí
sale el techo del sistema, que no depende de ningún servicio:

```
registros de un proveedor × latencia de la API ≤ 86.400 s por día
```

| Requisito o consideración del enunciado | Cómo se resuelve                                                                                                                                                                                                                                     | Dónde se prueba o se explica                                                                                                                                                                                              |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Una consulta diaria, repartida          | El día se parte en 1.440 slots de 57,5 s en las primeras 23 horas; cada registro tiene un slot base por hash que rota con la fecha; un planner encola los slots que vencen                                                                           | Medido con 1M de filas: 616 a 777 registros por slot                                                                                                                                                                      |
| Guardar el resultado                    | Una **ejecución** por registro y día, con máquina de estados y un único resultado terminal                                                                                                                                                           | Tests de propiedades sobre la máquina de estados                                                                                                                                                                          |
| Errores retryable y non-retryable       | Una función pura clasifica cada resultado por clase y por **alcance** (registro o proveedor); backoff con jitter                                                                                                                                     | Un test por fila de la tabla                                                                                                                                                                                              |
| Sin concurrencia por proveedor          | Dos barreras: message group por proveedor y un lease, un permiso exclusivo con vencimiento guardado en la base                                                                                                                                       | Simulador con fallas inyectadas; el mock de la API interna cuenta llamadas in-flight                                                                                                                                      |
| 1M de registros que escala N veces      | Lecturas paginadas por clave, cola corta, calculadora de factibilidad por proveedor                                                                                                                                                                  | `pnpm feasibility`; mediciones de la [sección 5](#5-capacidad-y-escala)                                                                                                                                                   |
| Todo el stack de AWS                    | SQS FIFO, ECS Fargate, Lambda, EventBridge Scheduler, RDS PostgreSQL, S3, Secrets Manager, CloudWatch                                                                                                                                                | [Sección 1 del diagrama de arquitectura](entregables/1-diagrama-de-arquitectura.md#1-arquitectura-en-aws) y ADR 0009 a 0011                                                                                               |
| Misma región y cuenta                   | Los procesos corren en subnets privadas de una VPC y llegan a los servicios de AWS por endpoints de VPC; la API interna comparte con nosotros la quota de concurrencia de Lambda de la cuenta                                                        | [Sección 3](#3-supuestos-y-preguntas-abiertas), [sección 1 del diagrama de arquitectura](entregables/1-diagrama-de-arquitectura.md#1-arquitectura-en-aws) y [sección 6.3](#63-seguridad); ADR 0010                        |
| La API interna ejecuta dos lambdas      | Nuestro timeout no frena a las lambdas: tras un timeout o un 502/504 el proveedor queda en cooldown (bloqueado un tiempo, para que la llamada anterior termine del otro lado); los workers no van en Lambda para no competir por la quota con la API | [Sección 3](#3-supuestos-y-preguntas-abiertas) (supuestos S3 a S5), [sección 4.1 de la justificación de decisiones](entregables/2-justificacion-de-decisiones.md#41-por-qué-el-message-group-no-alcanza), ADR 0004 y 0010 |

Tres cosas de este diseño que no son la respuesta habitual:

1. **Los errores tienen alcance.** Un `429` o un `401` hablan del proveedor y pausan al
   proveedor en lugar de gastar los intentos de cada registro.
2. **El message group solo no alcanza** para garantizar la exclusión. Se rompe cuando vence el visibility timeout de un mensaje o cuando la API sigue trabajando después de un timeout. Por eso hay
   una segunda barrera y un cooldown.
3. **La corrección se verifica con un simulador determinista** además de los tests de ejemplo.
   Encontró dos errores reales que la batería de tests unitarios dejaba pasar.

## 2. Requisitos

### Funcionales

| #   | Requisito                                                                                                                                                                                                                           |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | Cada registro tiene, por cada día operativo (24 horas exactas desde una hora fija sobre UTC), al menos un intento de consulta y como mucho una ejecución, con un único resultado terminal. Si no se pudo intentar, queda informado. |
| F2  | Las consultas se reparten de forma pareja a lo largo del día.                                                                                                                                                                       |
| F3  | El resultado de cada consulta queda guardado y se puede consultar por registro y fecha.                                                                                                                                             |
| F4  | Un error retryable se reintenta con backoff creciente; uno non-retryable se registra y termina.                                                                                                                                     |
| F5  | Nunca hay dos llamadas in-flight al mismo proveedor.                                                                                                                                                                                |
| F6  | Al cierre del día se sabe cuántos registros terminaron, fallaron, vencieron o faltaron, por proveedor.                                                                                                                              |

### No funcionales

| Atributo       | Objetivo                                                                                                   |
| -------------- | ---------------------------------------------------------------------------------------------------------- |
| Volumen        | 1.000.000 de consultas por día: 11,6 por segundo en promedio, 694 por minuto.                              |
| Escala         | N veces más registros sin rediseñar; el primer límite debe ser el requisito F5 y no una pieza del sistema. |
| Corrección     | F5 es un invariante. Prevalece sobre terminar el día.                                                      |
| Entrega        | At-least-once, con operaciones idempotentes. Nada se pierde sin que quede informado.                       |
| Disponibilidad | Una caída de cualquier pieza detiene llamadas, pero no rompe invariantes ni corrompe estado.               |
| Operación      | Un proveedor con problemas no afecta a los demás y se pausa solo.                                          |
| Seguridad      | El `body` y la respuesta no se registran en logs. La tabla de origen se trata como entrada no confiable.   |

### Objetivos operativos

Son la vara contra la que se miden las alarmas de la [sección 6](#6-operación-y-seguridad). Los valores son una propuesta
inicial, a ajustar con los datos de la etapa 1 del [plan](entregables/4-plan-de-desarrollo.md).

| Indicador                                                              | Objetivo                                                                                               | Cómo se mide                                                                                           |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| Tasa de finalización del día, por proveedor                            | ≥ 99 % de lo esperado en estado terminal distinto de `expired`                                         | Informe de conciliación                                                                                |
| Registros nunca planificados (`missing`)                               | 0                                                                                                      | Informe de conciliación, contra la marca de avance del planner (el último slot que terminó de encolar) |
| Registros planificados sin procesar (`unprocessed`)                    | Por debajo de las altas normales del día (umbral de la [etapa 1](entregables/4-plan-de-desarrollo.md)) | Informe de conciliación, contra la marca de avance del planner                                         |
| Violaciones de I1                                                      | 0                                                                                                      | Ninguna llamada simultánea vista por la API                                                            |
| Atraso del planner                                                     | ≤ 2 slots (unos 2 minutos)                                                                             | Último slot vencido menos la marca de avance (`planning.lag_slots`)                                    |
| Mensajes en la DLQ (la cola donde SQS deja lo que no se pudo procesar) | 0 al cierre del día                                                                                    | Métrica de la cola                                                                                     |
| Llamadas que empiezan después del cierre                               | 0                                                                                                      | Hora de inicio de cada intento contra el cierre                                                        |

Un día sin registros esperados no tiene tasa de finalización: el informe dice "n/a" y no 100 %.

El objetivo de faltantes se divide en dos porque la tabla recibe altas durante el día (supuesto
S13). Un registro dado de alta después de que pasó su slot aparece sin ejecución ese día, y eso no
es una pérdida. Sin una fecha de alta en la tabla de origen no se lo puede separar de un mensaje
perdido, así que el umbral de "planificados sin procesar" se fija con el ritmo de altas medido en
la [etapa 1](entregables/4-plan-de-desarrollo.md). Si la tabla tiene esa fecha, la conciliación puede excluirlos (pregunta abierta de la
[sección 3](#3-supuestos-y-preguntas-abiertas)).

### Fuera de alcance

Exponer los resultados a otros sistemas, consultas a request fuera del ciclo diario, y la
coordinación con otros consumidores de la misma API.

## 3. Supuestos y preguntas abiertas

El enunciado deja varias cosas sin decir. Cada supuesto tiene al lado qué cambia si resulta falso
y, cuando corresponde, la pregunta para el equipo que lo puede confirmar.

### Sobre la API interna

| #   | Supuesto                                                                                                                                               | Si es falso                                                                                                                                                                                                                                                                                                                                                                       | Pregunta para el equipo de la API                                                             |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| S1  | "Evitar concurrencia" es un límite duro de **una** llamada in-flight por proveedor. No es un límite de tasa.                                           | Si un proveedor admite k llamadas, se le dan k carriles (no construido; [sección 7](#7-límites-conocidos-y-lo-que-no-está-construido)).                                                                                                                                                                                                                                           | ¿Cuántas llamadas simultáneas tolera cada proveedor?                                          |
| S2  | Repetir una consulta es inocuo, o la API respeta `Idempotency-Key`.                                                                                    | Habría que pasar a "como mucho una vez" y aceptar consultas perdidas ([ADR 0002](adr/0002-la-ejecucion-es-la-fuente-de-verdad.md)).                                                                                                                                                                                                                                               | ¿Qué hace la API con una `Idempotency-Key` repetida: devuelve la respuesta guardada o un 409? |
| S3  | La API es **síncrona**: la respuesta llega cuando el proveedor ya contestó.                                                                            | Si la primera lambda responde 202 o invoca a la segunda de forma asíncrona, soltar el lease al recibir la respuesta deja al proveedor ocupado, y en ese momento no hay resultado que guardar. Habría que agregar una consulta de estado o un callback para el resultado, y mantener al proveedor enfriado un tiempo fijo después de cada 202.                                     | ¿La respuesta trae el resultado del proveedor o solo la aceptación del request?               |
| S4  | Delante de las lambdas hay un endpoint HTTP cuyo timeout de integración conocemos.                                                                     | Con API Gateway el corte llega como 504 antes que nuestro timeout (29 s por defecto en una API REST, 30 s como máximo en una API HTTP) mientras las lambdas siguen trabajando. Por eso 502 y 504 se tratan como resultado desconocido, con cooldown ([sección 4.3 de la justificación de decisiones](entregables/2-justificacion-de-decisiones.md#43-qué-se-reintenta-y-qué-no)). | ¿Qué hay delante: API Gateway, Function URL o ALB? ¿Con qué timeout?                          |
| S5  | Las lambdas de la API tienen un timeout conocido, menor o igual que `DOWNSTREAM_MAX_DURATION_MS`.                                                      | El cooldown termina antes de que la llamada anterior termine del otro lado y puede haber dos in-flight. Hay que subir `DOWNSTREAM_MAX_DURATION_MS` a ese valor; el máximo de Lambda es 1.800 s.                                                                                                                                                                                   | ¿Qué timeout tienen las dos lambdas? ¿La segunda es la que llama al proveedor?                |
| S6  | Los códigos HTTP de la API siguen su significado estándar.                                                                                             | Se ajusta la tabla de clasificación, que es una sola función.                                                                                                                                                                                                                                                                                                                     | ¿Qué códigos devuelve y cuándo manda `Retry-After`?                                           |
| S7  | La consulta es un `POST` al `endpoint` del registro con el `body` tal cual está guardado.                                                              | Si el método depende del registro, hace falta una columna más en la tabla o una regla por proveedor. El cliente HTTP es el único lugar que cambia.                                                                                                                                                                                                                                | ¿Todas las consultas son `POST`?                                                              |
| S8  | El despachador se autentica ante la API con su identidad de AWS ([sección 6.3](#63-seguridad)). Hoy el prototipo no firma ni manda token.              | Si la API exige otro mecanismo (token de servicio, mTLS), cambia el cliente HTTP y el secreto que lee el worker.                                                                                                                                                                                                                                                                  | ¿Cómo autentica la API a quien la llama? ¿Acepta IAM con SigV4?                               |
| S9  | Nadie más llama a la API para el mismo proveedor, o quien lo hace coordina con nosotros.                                                               | El lease cubre solo a este sistema. Con otro consumidor, la exclusión necesita un candado del lado de la API.                                                                                                                                                                                                                                                                     | ¿Quién más llama a esa API?                                                                   |
| S10 | La latencia media de 0,8 s es un valor de trabajo. No sale de ninguna medición; se eligió como orden de magnitud para una API que ejecuta dos lambdas. | Todas las cuentas de capacidad ([sección 5](#5-capacidad-y-escala)) escalan con la latencia. Se mide por proveedor en la [etapa 1](entregables/4-plan-de-desarrollo.md).                                                                                                                                                                                                          | ¿Hay métricas de duración por proveedor?                                                      |

### Sobre la tabla de registros

| #   | Supuesto                                                                                                                                  | Si es falso                                                                                                                                                                                                           |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S11 | La tabla es relacional, se puede leer directo y se le puede **agregar un índice**.                                                        | Réplica de lectura o copia propia del catálogo; el resto no cambia.                                                                                                                                                   |
| S12 | El `id` es único y estable: un registro conserva su `id` toda la vida y un `id` no se reutiliza.                                          | El slot sale del `id`. Si el `id` cambia, el registro cambia de slot y ese día puede no correr o correr dos veces. Si se reutiliza, la ejecución del día de un registro viejo bloquea a uno nuevo.                    |
| S13 | La tabla cambia durante el día: altas, bajas y cambios de proveedor.                                                                      | Se podrían quitar tres ramas del worker.                                                                                                                                                                              |
| S14 | Mayúsculas y forma Unicode no distinguen proveedores. El nombre se normaliza al leerlo (espacios en los extremos, forma NFC, minúsculas). | Dos proveedores distintos que solo difieren en mayúsculas compartirían carril, lease y pausa, y perderían velocidad. La salida es una tabla de alias. Separar por error un proveedor en dos rompería F5, que es peor. |
| S15 | La cantidad de proveedores y su reparto **no se conocen**. Se trabajó con 50 proveedores y reparto desigual (Zipf 1,1).                   | Ver [sección 5](#5-capacidad-y-escala): es el dato que más cambia el resultado.                                                                                                                                       |
| S16 | Las respuestas pesan del orden de 1 KB y pueden contener datos personales.                                                                | Cambian el almacenamiento y la retención.                                                                                                                                                                             |

### Sobre el día y el resultado

| #   | Supuesto                                                                                                                                                                                                                                                                                                                         | Si es falso                                                                                                                                       |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| S17 | "Diaria" es un día de 24 horas con una hora de inicio única para todo el deploy. El valor por defecto es 0 (el día empieza a las 00:00 UTC); los ejemplos usan 180, que es la medianoche de Argentina.                                                                                                                           | Si los proveedores están en husos distintos y cada uno necesita su propio cierre, hace falta un calendario por proveedor.                         |
| S18 | Se consulta todos los días, también fines de semana y feriados.                                                                                                                                                                                                                                                                  | Hoy el planner corre los siete días. Un calendario de días hábiles es un filtro en el planner y en la conciliación (no construido).               |
| S19 | Los proveedores atienden las 24 horas. El reparto incluye la madrugada.                                                                                                                                                                                                                                                          | Un proveedor con ventana de mantenimiento recibe llamadas que fallan o se pausan. Si atiende pocas horas, su capacidad diaria baja en proporción. |
| S20 | Lo que no terminó en el día no se arrastra al siguiente.                                                                                                                                                                                                                                                                         | Cambia la regla de vencimiento y aparece un atraso sin techo.                                                                                     |
| S21 | "Resultado" es la última respuesta final de la API: el código y el cuerpo de un 2xx, o de un 4xx que termina en `failed`. Un resultado retryable no guarda cuerpo. Lo lee el equipo que opera el sistema, con una consulta a la base, y se guarda mientras dure la retención (decisión pendiente, [sección 6.3](#63-seguridad)). | Si otro sistema necesita leer los resultados, hace falta una interfaz de salida, que hoy está fuera de alcance.                                   |

Preguntas sin respuesta que bloquean la salida a producción: cuántos proveedores hay y cuántos
registros tiene cada uno; la latencia real por proveedor; las preguntas de la tabla de la API;
si la tabla de origen tiene fecha de alta; cuánto tiempo hay que conservar los resultados.

### Por qué importan las dos lambdas

El enunciado dice solo que la API "ejecuta dos lambdas" y que todo está en la misma región y
cuenta. Aun así, el dato condiciona el diseño en tres puntos:

| Consecuencia                                                                                                                                                                                                                                              | Qué se hizo                                                                                                                                                                                                            |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Quota de concurrencia compartida.** Lambda permite 1.000 ejecuciones simultáneas por región y cuenta por defecto, entre todas las funciones. Si cada llamada ejecuta las dos lambdas, ocupa dos.                                                        | Workers en Fargate, que no usan esa quota ([ADR 0010](adr/0010-workers-en-fargate-planificador-en-lambda.md)). Los carriles son además el techo de llamadas simultáneas a la API ([sección 5](#5-capacidad-y-escala)). |
| **Latencia variable.** Cada lambda puede tener un arranque en frío.                                                                                                                                                                                       | Los 0,8 s de latencia son un supuesto (S10); se miden en la etapa 1 del [plan](entregables/4-plan-de-desarrollo.md).                                                                                                   |
| **Nuestro timeout no frena la llamada.** Si el worker corta a los 30 s, o la API responde 502 o 504, una lambda sigue hasta terminar o hasta su propio timeout (hasta 1.800 s). Si esa lambda está hablando con el proveedor, el proveedor sigue ocupado. | Cooldown del proveedor hasta `inicio de la llamada + DOWNSTREAM_MAX_DURATION_MS` ([ADR 0004](adr/0004-exclusion-por-proveedor-grupo-fifo-mas-lease.md)). Su valor correcto es el timeout real de las lambdas.          |

## 4. Casos borde y fallas

"Probado" indica dónde hay un test que cubre la fila: U = unitario, S = simulador, I =
integración, E = punta a punta.

### Fallas del propio sistema

| Qué pasa                                                | Qué hace el sistema                                                                                                                                                                                                                                                                                                     | Probado |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| El worker muere antes o durante la llamada              | El mensaje vuelve; con el lease vencido, el intento se cierra como interrumpido, el proveedor queda en cooldown hasta 75 s después del inicio del intento y se reintenta. Gasta un intento.                                                                                                                             | U, S    |
| El worker muere después de guardar, antes del ack       | El mensaje vuelve, la ejecución ya es terminal, se hace ack sin llamar.                                                                                                                                                                                                                                                 | U, S    |
| Redelivery del mensaje con la llamada todavía en curso  | El lease sigue vigente: se retiene el mensaje (queda invisible en la cola un rato, con `ChangeMessageVisibility`, y eso frena a los demás mensajes del proveedor). No hay segunda llamada ([sección 5.4 del diagrama de arquitectura](entregables/1-diagrama-de-arquitectura.md#54-redelivery-con-un-intento-abierto)). | U, S    |
| El mismo mensaje llega dos veces                        | El segundo encuentra la ejecución avanzada y se descarta.                                                                                                                                                                                                                                                               | U, S    |
| El planner se dispara dos veces o hay dos corriendo     | La marca de avance avanza con conditional write; el que pierde termina sin error.                                                                                                                                                                                                                                       | U, S    |
| El planner está caído una hora                          | Al volver planifica los slots atrasados, como mucho 10 por corrida (`run_limit`), sin saltear ninguno.                                                                                                                                                                                                                  | U, S    |
| Startup a mitad del día                                 | Igual que una caída desde el inicio del día: a las 14:00 se pone al día en unos 98 minutos, de a 10 slots por corrida.                                                                                                                                                                                                  | U       |
| Un slot no entra en el presupuesto de una corrida       | La corrida siguiente retoma desde el cursor dentro del slot.                                                                                                                                                                                                                                                            | U       |
| El planner está caído durante el cambio de día          | Los slots del día anterior que quedaron sin planificar se informan como `missing`. No se recuperan.                                                                                                                                                                                                                     | U       |
| Otro proceso guardó la ejecución primero                | El guardado devuelve `stale`. Antes de llamar: se suelta el lease y se retiene el mensaje. Después: el resultado se descarta y se cuenta.                                                                                                                                                                               | U, I    |
| El guardado se come el margen del lease antes de enviar | El intento se cierra como interrumpido sin enviar, se agenda el retry y se hace ack del mensaje (`lease_expiring`).                                                                                                                                                                                                     | U       |
| Falla al soltar el lease                                | Queda un aviso en el log; se hace ack del mensaje igual y el lease vence solo.                                                                                                                                                                                                                                          | U       |
| Deploy a mitad del día                                  | Con SIGTERM el worker deja de recibir y termina lo que tiene in-flight.                                                                                                                                                                                                                                                 | U       |
| Un worker se congela con el lease tomado                | Límite conocido de I1 ([sección 4.1 de la justificación de decisiones](entregables/2-justificacion-de-decisiones.md#41-por-qué-el-message-group-no-alcanza)).                                                                                                                                                           | S       |

### Fallas de lo que rodea al sistema

| Qué pasa                                               | Qué hace el sistema                                                                                                                                                                                                                                                               | Probado |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| La API devuelve 500, o no conecta, durante horas       | Se abre el circuit breaker del proveedor (corte tras 5 fallas seguidas). Mientras está abierto deja pasar una llamada de prueba por ventana. Los demás proveedores no se enteran. Un 503 pausa igual que un 429.                                                                  | U, S    |
| Un gateway delante de la API corta con 504 o 502       | Resultado desconocido: retry y cooldown del proveedor como tras un timeout propio ([sección 5.5 del diagrama de arquitectura](entregables/1-diagrama-de-arquitectura.md#55-timeout-o-504-con-cooldown-del-proveedor)). El mock de la API interna no tiene un perfil de 502 o 504. | U       |
| La API pide espera (429 con `Retry-After`)             | Pausa al proveedor por ese tiempo, con límite de una hora.                                                                                                                                                                                                                        | U, S, E |
| La API no responde                                     | Timeout a los 30 s, retry, y cooldown del proveedor.                                                                                                                                                                                                                              | U, S, E |
| Vence la credencial (401)                              | Pausa al proveedor. Ningún registro queda como fallido por eso.                                                                                                                                                                                                                   | U       |
| La API responde 409 por una `Idempotency-Key` repetida | Pasa si un intento anterior llegó a la API y su resultado se perdió (el worker murió). Hoy el 409 es non-retryable y la ejecución termina `failed` aunque la consulta haya salido bien. Depende de qué hace la API con la clave repetida (supuesto S2). No resuelto.              | —       |
| El proveedor sigue pausado al cierre                   | Sus ejecuciones pasan a `expired`, contadas por proveedor.                                                                                                                                                                                                                        | U, S    |
| Un proveedor tiene más carga de la que entra en el día | Su atraso crece en la cola. En el escenario de referencia llena la ventana de 120.000 mensajes de SQS FIFO y frena a los demás proveedores ([sección 5](#5-capacidad-y-escala)). El admission control no está construido.                                                         | —       |
| Cae la base                                            | Sin lease no hay llamada. SQS vuelve a entregar los mensajes. Tras 10 receives (unos 30 minutos) pasan a la DLQ y hay que reinyectarlos a mano.                                                                                                                                   | parcial |
| Cae la cola                                            | El planner no avanza la marca de avance y reintenta en el tick siguiente.                                                                                                                                                                                                         | —       |
| Un mensaje ilegible en la cola                         | Nunca se hace ack: vuelve cada 180 s, frena a su proveedor y tras 10 receives (unos 30 minutos) pasa a la DLQ. Solo puede venir de un error nuestro o de una inyección manual.                                                                                                    | U       |

### Datos

| Qué pasa                                                             | Qué hace el sistema                                                                                                                                                                                                                                                               | Probado |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| Una fila mal cargada (proveedor vacío, sin `body`)                   | Se saltea, se cuenta y el día sigue. Aparece en el informe como registro inválido.                                                                                                                                                                                                | U, I    |
| Un `endpoint` que apunta a otro host                                 | No se llama. `failed`, sin retries.                                                                                                                                                                                                                                               | U, I    |
| Un `endpoint` fuera del prefijo de ruta, con `..` o con un fragmento | No se llama: `invalid_request`, `failed` sin retries, con el motivo (`endpoint outside the base path`, `dot segment in the endpoint path`, `encoded dot, slash or backslash in the endpoint path`, `fragment not allowed`).                                                       | U       |
| Un `body` de más de 256 KiB, medido en UTF-8                         | La fila cuenta como inválida (`body: too large`): no se planifica y su contenido no se loguea. Si crece después de planificada, el worker la lee como inexistente y cancela la ejecución si ya había una.                                                                         | U       |
| Una respuesta enorme                                                 | La lectura tiene límite. Una respuesta 2xx que lo supera termina `failed`, sin retry; una de error se corta y se clasifica por su código. Si entra pero es grande, va a S3.                                                                                                       | U, I    |
| Una respuesta final con un byte nulo                                 | Postgres no admite `\u0000` dentro de `jsonb`. Un cuerpo en línea que lo contiene se guarda partido en `textParts` y se vuelve a unir al leer.                                                                                                                                    | U       |
| Un `id` con caracteres fuera de Latin-1                              | `Idempotency-Key` y `X-Correlation-Id` codifican con porcentajes lo que no sea ASCII visible, igual que el nombre del proveedor. Si aun así los headers no se pueden armar, `invalid_request` con motivo `invalid request headers`, sin retry y sin tocar la salud del proveedor. | U       |
| Un `body` con números grandes o decimales                            | Se envía byte por byte, sin pasar por un parser que redondee.                                                                                                                                                                                                                     | U, I    |
| Ids numéricos (`BIGINT`)                                             | La paginación ordena por la columna real, no por su texto.                                                                                                                                                                                                                        | I       |
| Mismo proveedor escrito con otras mayúsculas o forma Unicode         | Se normaliza al leer (supuesto S14): sin espacios en los extremos, NFC y minúsculas. Comparten carril, lease, pausa y métricas.                                                                                                                                                   | U       |
| Se borra un registro durante el día                                  | Su ejecución pasa a `cancelled`.                                                                                                                                                                                                                                                  | U, S    |
| Un registro cambia de proveedor durante el día                       | Se reencola el mensaje en el message group del proveedor nuevo.                                                                                                                                                                                                                   | U, S    |
| Se agrega un registro cuyo slot ya pasó                              | Corre desde el día siguiente. Ese día figura como `unprocessed` ([sección 2](#2-requisitos), objetivos operativos).                                                                                                                                                               | U       |
| Días no hábiles                                                      | Hoy se consulta todos los días (supuesto S18). Un calendario de días hábiles no está construido.                                                                                                                                                                                  | —       |

Las filas marcadas "—" son comportamientos que se deducen del código y no tienen un test
directo. "Parcial" en la caída de la base: están probados la redelivery cuando el procesamiento
falla y el paso a la DLQ tras el receive count máximo, pero ningún test hace caer la
base.

## 5. Capacidad y escala

### El techo lo pone el requisito

Con un solo carril por proveedor, un proveedor con K registros y un costo por llamada L necesita
`K × L` segundos de las 86.400 del día. L es la latencia media de la API más lo que el carril
tarda en la cola y en la base por cada mensaje; la calculadora supone 100 ms para eso
(`--overhead-ms`, un supuesto sin medir). Dejando 30 % de margen para retries:

```
registros por proveedor ≤ 86.400 × 0,7 / L        con L = 0,8 s + 0,1 s  →  67.200 registros
```

`pnpm feasibility` hace esta cuenta por proveedor e imprime sus supuestos: una llamada in-flight por
proveedor, un carril ocupado desde la recepción hasta el borrado, 86.400 s por día y utilización
objetivo de 0,7. Con 1M de registros, 50 proveedores y un reparto desigual (Zipf 1,1) a 800 ms
por llamada, **dos proveedores no entran en el día** y un tercero queda justo: el más grande
tiene 261.182 registros, una utilización de 2,72, y necesitaría 2,7 días de carril. Sin el
sobrecosto (`--overhead-ms 0`) la utilización baja a 2,42 y el veredicto es el mismo.

Esto es lo primero que hay que validar con datos reales (supuesto S15), y es también el primer
límite al escalar N veces: con 10 veces más registros y los mismos 50 proveedores, no entra
ninguno ni con reparto parejo. Las salidas son tres y ninguna es técnica solamente: más
proveedores, una API más rápida, o acordar con cada proveedor cuántas llamadas simultáneas
tolera y darle esa cantidad de carriles.

### La ventana de 120.000 mensajes de SQS FIFO

SQS FIFO revisa los primeros 120.000 mensajes de la cola para decidir qué message groups puede entregar.
Si esos 120.000 son de proveedores que no avanzan, los mensajes de los demás quedan detrás y no
se entregan aunque sus proveedores estén libres. No hace falta una pausa para llegar ahí: alcanza
con un proveedor que recibe más de lo que atiende.

Cuenta con el escenario de referencia (1M de registros, 50 proveedores, Zipf 1,1, 0,9 s por
llamada contando el sobrecosto, slots repartidos en la ventana de 1.380 minutos):

| Proveedor  | Registros | Llegan por minuto | Atiende por minuto | Se acumulan por minuto |
| ---------- | --------- | ----------------- | ------------------ | ---------------------- |
| El mayor   | 261.182   | 189,3             | 66,7               | 122,6                  |
| El segundo | 121.846   | 88,3              | 66,7               | 21,6                   |
| El tercero | 78.003    | 56,5              | 66,7               | 0                      |
| **Total**  |           |                   |                    | **144**                |

`120.000 / 144 ≈ 830 minutos`: la cola llega a la ventana cerca de las **14 horas** del día
operativo, en un día normal y sin ninguna falla. Sin el sobrecosto (0,8 s por llamada, 75 por
minuto) se acumulan 128 por minuto y el límite llega cerca de las 16 horas.

A partir de ahí los demás proveedores dejan de recibir mensajes a su ritmo: solo avanzan a medida
que los dos grandes consumen la cabeza de la cola, unos 133 mensajes por minuto entre los dos,
contra unos 450 por minuto que llegan del resto. El día termina con atraso en todos.

Mitigaciones:

- **Hoy:** la alarma de mensajes visibles (> 50.000) salta unas 8 horas antes. Lo que se puede hacer es deshabilitar el schedule del planner para que no encole más mientras los
  workers drenan la cola. Los slots que no se planifiquen salen como `missing` en el informe del día.
- **Admission control (diseño, no construido).** El planner no encola para un proveedor
  que ya tiene más mensajes en cola de los que puede atender en un plazo fijo.
  - Dato que necesita: mensajes en cola por proveedor, calculado como encolados del día menos
    ejecuciones creadas del día para ese proveedor. Los encolados los cuenta el planner en
    su estado; las ejecuciones creadas salen de la base con un índice por fecha y proveedor.
  - Límite: la capacidad del proveedor en 30 minutos (`30 × 60 / L`, unos 2.000 mensajes a 0,9 s)
    y una suma de límites por debajo de 50.000, el umbral de la alarma de mensajes visibles.
  - Lo que sobra no se encola. Se guarda como pendiente, con su proveedor, y el
    planner lo encola en orden cuando el proveedor baja del límite. Lo que sigue pendiente al
    cierre aparece en el informe como "no admitido", separado de los faltantes.
  - Con eso la cola refleja lo que cada proveedor puede atender, y el atraso queda en la base,
    donde se mide por proveedor.
- **Alternativas de fondo:** una cola por proveedor grande, o la base como cola
  ([ADR 0009](adr/0009-cola-sqs-fifo-con-un-grupo-por-proveedor.md)).

Ni la cola en memoria ni el simulador modelan esta ventana: en ellos el atraso de un proveedor
nunca frena a otro. El escenario `hot-provider` muestra el atraso del proveedor grande pero no
este efecto.

### Mediciones

En local, con 1.000.000 de filas en Postgres 17 (Docker). No son mediciones en AWS. La medición
del planner es del envío secuencial; hoy manda hasta 8 batches de `SendMessageBatch` a la vez
(`SQS_SEND_CONCURRENCY`) y eso no se volvió a medir.

| Medida                                              | Valor                        |
| --------------------------------------------------- | ---------------------------- |
| Registros por slot                                  | 616 a 777 (media 694)        |
| Lectura de una página de 500 registros de un slot   | 3 ms                         |
| Planner, envío secuencial al emulador de SQS        | ≈ 1.170 mensajes por segundo |
| Trabajo del planner por minuto de reloj             | ≈ 0,6 s                      |
| Tamaño de 999.000 ejecuciones con respuesta de 1 KB | 1,63 GB                      |
| Conciliación de 1.000.000 de registros              | 11 s                         |

### Qué se rompe primero

Las columnas de 10M y 100M son estimaciones lineales a partir de las mediciones de 1M.

| Volumen diario                             | 1M                                                            | 10M                                         | 100M                                                                                |
| ------------------------------------------ | ------------------------------------------------------------- | ------------------------------------------- | ----------------------------------------------------------------------------------- |
| Llamadas por segundo                       | 11,6                                                          | 116                                         | 1.157                                                                               |
| Mensajes por minuto                        | 694                                                           | 6.944                                       | 69.444                                                                              |
| Mínimo de carriles a 0,9 s, reparto parejo | 15                                                            | 149                                         | 1.488                                                                               |
| Escrituras por segundo en la base          | 58                                                            | 580                                         | 5.800                                                                               |
| Almacenamiento por día (1 KB)              | 1,6 GB                                                        | 16 GB                                       | 163 GB                                                                              |
| Planner                                    | ≈ 0,6 s por minuto en secuencial                              | ≈ 6 s por minuto en secuencial              | ≈ 60 s por minuto en secuencial; el envío en paralelo no está medido                |
| Conciliación                               | 11 s                                                          | ≈ 2 minutos                                 | ≈ 18 minutos de un máximo de 30 en Lambda (1.800 s): conviene pasarla a task de ECS |
| Cola SQS FIFO                              | ventana de 120.000 a media tarde si hay proveedores saturados | ventana en pocas horas                      | modo de alto rendimiento y admission control obligatorio                            |
| Base de datos                              | instancia chica                                               | instancia mediana, particionado obligatorio | revisar la decisión (ADR 0011)                                                      |

"Mínimo de carriles" es `llamadas por segundo × costo por llamada / 0,7` y supone la carga
repartida pareja entre muchos proveedores. Con el reparto Zipf del ejemplo, `pnpm feasibility`
pide 55 carriles para 1M con 50 proveedores, porque los tres más grandes necesitarían 4, 2 y 2;
con un carril por proveedor solo hay 50 utilizables. La fila que manda es la de cada proveedor, de la
calculadora: si un proveedor no entra en su carril, ningún total lo arregla.

Lo primero que se rompe, en orden:

1. **Por proveedor, desde 1M:** el carril de los proveedores grandes y, con eso, la ventana de
   120.000 mensajes. Se ve en la [etapa 1](entregables/4-plan-de-desarrollo.md) con los datos reales.
2. **A 10M:** el almacenamiento (480 GB con 30 días de retención) obliga a tener el particionado
   y la retención construidos. El planner y la conciliación todavía entran.
3. **A 100M:** el planner, medido en secuencial, deja de entrar en su minuto si el envío en
   paralelo no rinde lo que se espera, el reconciler se acerca
   al máximo de una Lambda y pasa a una task de ECS o a contadores por slot, y 5.800 escrituras
   por segundo piden revisar la base.

### Cómo se reparte la carga entre los slots

El slot base es `hash(id) mod 1440`. Un hash devuelve un número que parece al azar y cambia por
completo ante cualquier cambio de la entrada: ids consecutivos no caen en slots vecinos, y el hash
no ve ni el proveedor ni el orden de carga. Si los primeros 50.000 registros son de un mismo
proveedor, quedan unos 35 por slot durante todo el día, por debajo de las 63 llamadas que entran
en un slot de 57,5 s con 0,9 s por llamada.

Con rangos de ids (los primeros ~694 al slot 0 y así) esos 50.000 caerían en los primeros 72
slots, unos 69 minutos, contra una capacidad de unas 4.600 llamadas en ese tiempo. El hash existe para que la forma en
que se cargaron los datos no se traslade a la forma en que se reparten las llamadas. La rotación
por fecha ([sección 4.2 de la justificación de decisiones](entregables/2-justificacion-de-decisiones.md#42-cómo-se-reparte-el-día-y-por-qué-no-se-encola-todo-al-empezar)) suma el mismo desplazamiento a todos los registros, así que no cambia este
reparto.

Un proveedor con _n_ registros aparece en un slot dado con probabilidad ≈ 1 − e^(−n/1440): 63 % con
1.440 registros, 97 % con 5.000. Los proveedores grandes están en todos los slots, así que la
cantidad de proveedores por slot es casi constante y se conoce antes de empezar el día.

### Los dos extremos del reparto por proveedor

| Reparto                                                                          | Qué limita                                                                                                                                                   | Qué se hace                                                                                                                                                                 |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Pocos proveedores con muchos registros**                                       | La capacidad de cada proveedor: como mucho ~67.200 registros por día con 0,9 s.                                                                              | Más concurrencia acordada con el proveedor o una API más rápida. Con cómputo no se arregla.                                                                                 |
| **Muchos proveedores con pocos registros** (por ejemplo 100.000 con 10 cada uno) | La regla de uno por proveedor casi no frena. Manda `llamadas por segundo × latencia`. El planner manda el slot entero cuando vence, así que llega en ráfaga. | Los carriles son el freno: 80 carriles vacían un slot de 694 en unos 8 s y limitan a 80 las llamadas simultáneas a la API (160 ejecuciones de Lambda de la quota de 1.000). |

En el segundo extremo, **agregar tasks no ayuda**. Con 680 carriles el slot saldría entero
en menos de un segundo: va contra "distribuidas a lo largo del día", pide unas 1.300 ejecuciones de
Lambda simultáneas a una cuenta que admite 1.000 por defecto, y no adelanta el día, porque el slot
siguiente vence igual a su hora.

### Cuándo agregar tasks

- **Por disponibilidad:** siempre dos, en AZ distintas.
- **Por volumen:** cuando los carriles no alcanzan para vaciar cada slot antes de que venza el
  siguiente. Cada task tiene `WORKER_CONCURRENCY` carriles, 16 por defecto y hasta 40.
  Cada carril atiende un mensaje a la vez. `tareas × WORKER_CONCURRENCY`
  se compara con dos números: el mínimo de carriles de la tabla anterior (15 con 1M) y la
  cantidad de proveedores que pueden tener mensajes a la vez, uno por carril (50 en el ejemplo).
  Dos tasks por defecto dan 32: cubren el volumen, y si los 50 proveedores tienen un mensaje al
  mismo tiempo algunos esperan a que se libere un carril. Para que ninguno espere hacen falta 4
  tasks, o 2 con `WORKER_CONCURRENCY` en 25. Con 10M y carga pareja hacen falta 149 carriles:
  4 tasks de 40.
- **Nunca por largo de cola.** Una cola llena de mensajes de un solo proveedor se atiende de a uno,
  con o sin más tasks.

Hoy la cantidad de tasks es fija. Las dos formas de ajustarla, ninguna construida:

1. **Una vez por día.** El volumen y los proveedores salen del catálogo, y el slot de cada registro
   se conoce de antemano. Un paso de la conciliación puede fijar la cantidad deseada del servicio
   de ECS para el día siguiente.
2. **Durante el día.** El worker publica la ocupación de sus carriles y ECS Service Auto Scaling
   mantiene ese valor debajo de un umbral. Si los carriles siguen llenos cuando llega el slot
   siguiente, hay atraso y hace falta otra task.

El planner no decide la escala aunque conozca los proveedores de cada slot. Tiene un solo
trabajo, no necesita permisos sobre ECS, y decidir 1.440 veces por día daría el mismo número.

## 6. Operación y seguridad

### 6.1 Observabilidad

- **Logs** en JSON. Cada línea del worker lleva `executionId`, `provider`, `attempt`,
  `deliveryCount` y `correlationId`. El `correlationId` viaja a la API interna en `X-Correlation-Id`.
  Si la API lo registra, una sola consulta en CloudWatch Logs Insights junta las dos puntas de una
  llamada. Nunca se loguea el `body` ni la
  respuesta.
- **Errores en el log** con una forma única: nombre, código del catálogo de errores, mensaje
  recortado y las primeras líneas del stack. Antes de loguear se borra lo que parece una
  credencial. Un error fatal deja una línea y termina el proceso para que el orquestador lo
  reemplace.
- **Métricas** en formato EMF de CloudWatch, todas de un catálogo con nombre, unidad y
  dimensiones permitidas. Sin el id de registro como dimensión. Lo que SQS publica por su cuenta
  (profundidad, antigüedad, DLQ) no se emite desde el código.
- **Salud.** Worker y planner escriben un heartbeat que lee el chequeo del container. Un proceso
  colgado deja de latir y el orquestador lo reemplaza.
- **Informe del día** de la conciliación: es el indicador principal del sistema.

Las prácticas de logs, errores y métricas están en
[reglas-de-arquitectura.md](reglas-de-arquitectura.md), sección 6.

Las alarmas no están creadas porque no hay infraestructura como código, pero cada una ya tiene
de dónde leer:

| Alarma                                  | Fuente                                                                                    | Umbral                      | Qué hacer                                                                                                                                 |
| --------------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Mensajes en la DLQ                      | SQS: `ApproximateNumberOfMessagesVisible` de la DLQ                                       | > 0                         | Leer el mensaje, corregir la causa y reinyectarlo a mano.                                                                                 |
| Antigüedad del mensaje más viejo        | SQS: `ApproximateAgeOfOldestMessage`                                                      | > 30 min                    | Ver en el log qué proveedor tiene mensajes retenidos (`dispatch.message` con `outcome` `provider_paused` o `parked`) o si faltan workers. |
| Mensajes visibles                       | SQS: `ApproximateNumberOfMessagesVisible`                                                 | > 50.000                    | Se acerca la ventana de 120.000 de SQS FIFO ([sección 5](#5-capacidad-y-escala)); ver la mitigación de esa sección.                       |
| Atraso del planner                      | Propia: `planning.lag_slots` (máximo en 5 min); sin datos cuenta como falla               | > 5                         | El planner no corre o no termina dentro de su presupuesto.                                                                                |
| Nunca planificados al cierre            | Propia: `reconciliation.missing`, sin dimensión y por proveedor; solo del día de ayer     | > 0                         | El planner no llegó a todos los slots; el informe trae una muestra de ids.                                                                |
| Planificados sin procesar al cierre     | Propia: `reconciliation.unprocessed`, sin dimensión y por proveedor; solo del día de ayer | > umbral de altas del día   | Mensajes perdidos o altas tardías; revisar la muestra de ids contra la fecha de alta.                                                     |
| Finalización del día                    | Propia: `reconciliation.completion_rate`, sin dimensión y por proveedor                   | < 0,99                      | Revisar el informe del día de ese proveedor.                                                                                              |
| Un proveedor pausado de forma sostenida | Propia: `dispatch.message` con `outcome` `provider_paused` o `parked`, por proveedor      | > 0 en 12 períodos de 5 min | Pausa larga o credencial vencida del lado del proveedor.                                                                                  |
| Llamadas que fallan                     | Propia: `dispatch.attempt` con `verdict` distinto de `success`, por proveedor             | > 20 % en 15 min            | Mirar el estado del proveedor y su circuit breaker.                                                                                       |
| Fallas al procesar mensajes             | Propia: `dispatch.processing_failed`                                                      | > 0 en 3 períodos de 5 min  | Errores fuera de lo esperado (base caída, bug): ver el log del error.                                                                     |
| Resultados perdidos por concurrencia    | Propia: `dispatch.completion_lost`                                                        | > 0                         | No debería pasar nunca: indica dos workers sobre la misma ejecución.                                                                      |
| Ejecuciones guardadas que no se leen    | Propia: `dispatch.unreadable_execution`                                                   | > 0                         | Una fila contradice su estado (edición a mano o bug): el log trae la clave y el motivo.                                                   |
| Worker colgado                          | Chequeo de salud del container (heartbeat)                                                | Falla el chequeo            | El orquestador reemplaza la task; si se repite, buscar la llamada que no vuelve.                                                          |
| Proceso que termina por un error fatal  | Filtro de métricas sobre el log `fatal error, exiting`                                    | > 0                         | Leer la línea: trae el evento, el error y el stack.                                                                                       |

### 6.2 Startup, conexiones y graceful shutdown

- **Startup.** Cada proceso espera a la base y a la cola antes de trabajar. Reintenta lo
  transitorio hasta 30 s y termina con un error claro ante uno permanente: credenciales
  inválidas, esquema atrasado o una cola que no existe o no es FIFO.
- **Conexiones.** Cada proceso tiene un pool acotado. Con 2 tasks de worker el total ronda las 40
  conexiones, así que no hace falta RDS Proxy. Haría falta si el worker pasara a Lambda, porque
  cada invocación abre las suyas.
- **Graceful shutdown.** Al recibir la señal de apagado, el worker deja de pedir mensajes y termina
  las llamadas en curso, como mucho en 55 s. El orquestador tiene que esperar más que eso, para
  que un deploy no corte intentos a la mitad.

### 6.3 Seguridad

**Entrada no confiable.** La tabla de origen es de otro equipo.

- El `endpoint` solo puede resolver al origen de la API interna y dentro del prefijo de ruta de
  la URL base, sin redirecciones ni credenciales en la URL. Se rechazan los segmentos `.` y `..`,
  los separadores codificados (`%2e`, `%2f`, `%5c`) y los fragmentos, porque un servidor o un
  proxy podría decodificarlos después del control.
- Un `body` de más de 256 KiB, medido en UTF-8, hace inválida la fila (`body: too large`). Las
  filas inválidas se saltean y se cuentan, sin loguear su contenido.
- El nombre del proveedor se normaliza (S14) y los ids viajan en los headers codificados con
  porcentajes.

**Autenticación ante la API interna.** Hoy el cliente HTTP no firma ni manda token. Cómo se
autentica es una pregunta abierta para el equipo de la API (supuesto S8). La propuesta es que el
worker firme cada request con el rol IAM de su task, sin secrets que rotar. Cambia solo el adapter
HTTP.

**Permisos.** Cada componente tiene solo los permisos que usa:

- en la cola, el planner encola, el worker recibe, borra, retiene y reencola, y el reconciler no la
  toca;
- en la base hay tres roles: uno para las migraciones, que es el único que cambia el esquema; uno
  para worker, planner y reconciler, que lee y escribe las tablas propias; y lectura sobre las
  columnas que se usan de la tabla de registros, que es ajena;
- el índice de slots de la tabla de registros lo crea su dueño antes del primer deploy, porque en
  Postgres solo el dueño de una tabla puede crearle un índice.

**Red.** Lo mismo que en el [diagrama de arquitectura](entregables/1-diagrama-de-arquitectura.md#1-arquitectura-en-aws):

- Todo corre en subnets privadas de una VPC. Ningún componente tiene IP pública y la base solo
  acepta conexiones del worker, el planner y el reconciler.
- Los procesos llegan a los servicios de AWS por VPC endpoints, sin salida a internet.
- El worker llama a la API interna por HTTPS. Cómo está expuesta la API no se sabe (supuesto S4).

**Secrets y cifrado.** Las credenciales de la base están en Secrets Manager. La cola, la base y
el bucket están cifrados en reposo, y la conexión a la base usa TLS. En producción la
configuración no arranca si la API interna no es HTTPS o si la base no exige TLS.

**Datos personales.**

| Dónde viven                | Qué hay                                  | Quién lo lee                                                                      |
| -------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------- |
| Tabla de registros (ajena) | `body` de cada consulta                  | El worker, para enviarlo. No se copia.                                            |
| `executions.result` y S3   | Respuesta final de la API (supuesto S21) | Quien tenga acceso a la base. En S3 queda la referencia desde `executions.result` |
| Cola y logs                | Solo ids, proveedor, fecha e intento     | Operación                                                                         |

La retención es una decisión pendiente del negocio. La propuesta es 30 días para los resultados
en la base (borrando particiones diarias, [ADR 0011](adr/0011-estado-en-postgresql-gestionado.md)),
la misma regla de ciclo de vida en el bucket, y 14 días en la DLQ, que es el
máximo de SQS. Los logs no tienen datos personales y siguen la retención estándar de la cuenta.

## 7. Límites conocidos y lo que no está construido

**Límites del diseño**

- La exclusión por lease no es perfecta ante un worker congelado ([sección 4.1 de la justificación de decisiones](entregables/2-justificacion-de-decisiones.md#41-por-qué-el-message-group-no-alcanza)).
- El lease cubre solo a este sistema. Otro consumidor de la misma API no lo ve.
- Un proveedor con más carga de la que entra en el día llena la ventana de 120.000 mensajes de
  SQS FIFO y frena a los demás. En el escenario de referencia pasa a media tarde de un día normal
  ([sección 5](#5-capacidad-y-escala)). El admission control es diseño, no está construido.
- Una caída de la base de más de media hora manda mensajes a la DLQ,
  y nada los reinyecta solo.
- Un `401` o `403` propio de un registro pausaría a todo su proveedor.
- El cooldown tras un timeout supone que las lambdas de la API no siguen más de
  `DOWNSTREAM_MAX_DURATION_MS` (60 s por defecto). Si su timeout es mayor, hay
  que subirlo a ese valor (supuesto S5).
- Cada slot sale entero cuando vence, cada 57,5 s. Con muchos proveedores chicos llega en ráfaga a
  la API interna, y lo único que la frena es la cantidad de carriles ([sección 5](#5-capacidad-y-escala)).
- El circuit breaker es por proveedor y necesita 5 fallas seguidas. Con proveedores de pocos
  registros casi nunca se abre, y si la que cae es la API interna cada proveedor gasta sus
  intentos por separado. No hay un freno global.
- Por la rotación de slots, la consulta de un registro sale cada 15,2 o 38,2 horas, según el día
  ([sección 4.2 de la justificación de decisiones](entregables/2-justificacion-de-decisiones.md#42-cómo-se-reparte-el-día-y-por-qué-no-se-encola-todo-al-empezar)).
- Un 409 por una `Idempotency-Key` repetida termina `failed` aunque la consulta haya salido bien
  ([sección 4](#4-casos-borde-y-fallas)).

**No construido**

- Infraestructura como código, y cualquier deploy en AWS. Los handlers de Lambda tienen
  tests unitarios y nunca se deployaron.
- Autenticación ante la API interna ([sección 6.3](#63-seguridad)).
- Adapter de S3 para respuestas grandes. Particionado y retención de la tabla de ejecuciones.
- Admission control por proveedor ([sección 5](#5-capacidad-y-escala)). Ni la cola en memoria ni el simulador modelan
  la ventana de 120.000 mensajes.
- Que el planner no encole para un proveedor pausado. Hoy sus mensajes se encolan y quedan retenidos o pospuestos; el
  [plan](entregables/4-plan-de-desarrollo.md#2-etapas) lo pone en la etapa 4, antes de producción.
- Un perfil de 502 y 504 en el mock de la API interna.
- Más de una llamada simultánea por proveedor.
- Ajuste automático de la cantidad de tasks de workers ([sección 5](#cuándo-agregar-tasks), "Cuándo agregar tasks").
- Reparto de cada slot dentro de sus 57,5 s.
- Recuperación de slots de días anteriores y replanificación automática de faltantes.
- Calendario por país, por proveedor o de días hábiles.
- Alarmas y dashboards. Las métricas que leen ya se emiten ([sección 6](#6-operación-y-seguridad)); falta crearlos junto con la
  infraestructura. Los chequeos de salud ya existen en el código; falta declararlos en las
  task definitions.
- Consumo o reinyección automática de la DLQ.
- Pruebas de carga. No hay ninguna prueba que corra el flujo completo con 1M de registros.

## 8. Cómo comprobar lo que dice este documento

Hace falta Node 22, pnpm y Docker.

```sh
pnpm install
pnpm gate                # lint, formato, tipos, tests unitarios, build
pnpm stack:up            # Postgres y ElasticMQ
pnpm test:integration    # adaptadores contra servicios reales
pnpm test:e2e            # un día completo
pnpm demo                # el sistema entero en Docker, con fallas por proveedor
pnpm simulate            # todas las fallas a la vez; verifica I1 a I6
pnpm simulate -- --preset known-limit-freeze   # el límite conocido de I1
pnpm feasibility -- --records 1000000 --providers 50 --skew zipf:1.1 --latency-ms 800
```

Última corrida de la demo (2026-12-02): 300 de 300 registros en estado terminal, 311 llamadas
vistas por el mock de la API interna, como máximo una llamada in-flight por proveedor y 0 violaciones.
