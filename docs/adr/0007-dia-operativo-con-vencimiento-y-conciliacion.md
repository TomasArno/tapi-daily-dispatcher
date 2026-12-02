# 0007. Día operativo de 24 horas fijas, con vencimiento, y conciliación como red de seguridad

- Estado: aceptado (2026-11-30)

## Contexto

"Diaria" obliga a decidir tres cosas que el enunciado no dice:

- **Qué es un día.** El enunciado no dice en qué huso horario. Si los proveedores están en más de un
  país (supuesto, sin confirmar), cada uno tiene su medianoche, y en los husos con horario de verano
  un día de calendario dura 23 o 25 horas.
- **Qué pasa con lo que no terminó.** Un proveedor caído tres horas deja consultas pendientes al
  cierre.
- **Cómo se sabe que no se perdió nada.** Un mensaje que nunca se encoló no deja rastro en ningún
  lado.

## Decisión

- **Día operativo:** día de 24 horas exactas que empieza `BUSINESS_DAY_START_OFFSET_MINUTES` después
  de las 00:00 UTC. Es un tipo explícito (`BusinessDate`); el dominio trabaja en milisegundos UTC.
- **Vencimiento:** el inicio de la fecha operativa siguiente. **Ninguna llamada empieza después**
  (I4). Se verifica al recibir el mensaje, antes de guardar el intento y otra vez justo antes de
  enviar.
- **Lo que no terminó, vence.** Una ejecución que no llegó a un resultado pasa a `expired`. No se
  arrastra al día siguiente, porque ese día ya trae su propia consulta del mismo registro.
- **`ReconcileDay`** cierra el día: vence lo que quedó abierto, recorre el catálogo y busca los
  registros **sin ejecución**. Con la marca de avance del planner (el último slot que terminó de encolar) los separa en dos grupos, cada uno con su
  cantidad, global y por proveedor, y una muestra de ids:
  - `missing`, **nunca planificado**: su slot del día quedó después de la marca, el planner no
    llegó. Mientras el día corre incluye también los slots que todavía no vencieron.
  - `unprocessed`, **planificado sin procesar**: su slot se encoló y no hay ejecución. Sigue en la
    cola detrás de su proveedor, la cola lo perdió, o se dio de alta después de su slot.
- **Tasa de finalización:**
  `(succeeded + failed + exhausted + cancelled) / (ejecuciones + missing + unprocessed)`, y `null`
  si el denominador es 0. `expired` no cuenta como terminado: un proveedor pausado todo el día da 0
  %.
- **No se vence un intento que puede seguir en curso.** Un `in_progress` cuyo intento empezó hace
  menos que el TTL del lease queda abierto; lo cierra su worker al terminar o una corrida posterior.
  Vencerlo haría perder el resultado de una llamada que todavía puede volver bien.
- Un mensaje que llega tarde deja una ejecución `expired` con cero intentos. Así un registro sin
  ejecución significa una sola cosa: nunca planificado, o planificado y perdido.
- El reconciler informa; no replanifica. Publica `reconciliation.missing`,
  `reconciliation.unprocessed` y `reconciliation.completion_rate` solo para el día de ayer, ya
  cerrado.

## Consecuencias

- El atraso está acotado: nunca se acumula de un día al otro, y el peor caso de carga es conocido.
- Una caída larga cerca del cierre hace perder la consulta de ese día para esos registros. Queda
  contada como `expired`, por proveedor.
- Una llamada que empezó a las 23:59:59 puede terminar después del cierre. Es válido: el invariante
  habla de cuándo empieza.
- Hay **un solo desplazamiento por deploy**. Si cada país necesitara su propio cierre, haría falta
  un calendario por proveedor; no está construido.
- Los slots que quedaron sin planificar de un día anterior no se recuperan: el reconciler los
  informa. Un registro agregado después de que pasó su slot corre desde el día siguiente.
- El objetivo de "0 faltantes" no se puede pedir tal cual mientras haya altas durante el día: un
  alta posterior a su slot aparece como `unprocessed` y no es una pérdida. El objetivo es 0 para
  `missing` y, para `unprocessed`, un umbral fijado con el ritmo de altas real. Si la tabla de
  origen tiene fecha de alta, el reconciler puede excluirlas y el objetivo vuelve a ser 0 (pregunta
  abierta del diseño, [sección 3](../diseno.md#3-supuestos-y-preguntas-abiertas)).
- Recorrer el catálogo completo cuesta en proporción a N (ver mediciones en el documento de diseño).
  El resumen por estado y el conteo del catálogo corren con su propio `statement_timeout` de 120 s
  (`SCAN_STATEMENT_TIMEOUT_MS`); el resto de las sentencias sigue con 15 s. `SummarizeDay` es la
  versión barata para consultar seguido.
- Nada agenda el reconciler en este repositorio; lo agenda la infraestructura (ADR 0010).

## Alternativas consideradas

- **Arrastrar lo pendiente al día siguiente.** El atraso crece sin techo cuando un proveedor falla
  seguido, y un mismo registro podría consultarse dos veces el mismo día.
- **Ventana móvil por registro ("cada 24 horas desde el último éxito").** No hay un "día" que cerrar
  ni que informar, y los horarios derivan con cada retry.
- **Día de calendario en un huso con horario de verano.** Días de 1.380 o 1.500 minutos rompen el
  reparto en 1.440 slots dos veces al año.
- **Sin vencimiento: reintentar hasta que salga.** El atraso de hoy se suma al de mañana.
- **Replanificar automáticamente los faltantes.** Tapa el problema que la conciliación existe para
  mostrar. Se puede agregar cuando se conozcan las causas reales.
