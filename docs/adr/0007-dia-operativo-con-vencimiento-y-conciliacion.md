# 0007 — Día operativo de 24 horas fijas, con vencimiento, y conciliación como red de seguridad

- Estado: aceptado (2026-11-30)

## Contexto

"Diaria" obliga a decidir tres cosas que el enunciado no dice:

- **Qué es un día.** tapi opera en cinco países y hay husos con horario de verano, donde un día
  de calendario dura 23 o 25 horas.
- **Qué pasa con lo que no terminó.** Un proveedor caído tres horas deja consultas pendientes al
  cierre.
- **Cómo se sabe que no se perdió nada.** Un mensaje que nunca se encoló no deja rastro en
  ningún lado.

## Decisión

- **Fecha operativa:** día de 24 horas exactas que empieza
  `BUSINESS_DAY_START_OFFSET_MINUTES` después de las 00:00 UTC. Es un tipo explícito
  (`BusinessDate`); el dominio trabaja en milisegundos UTC.
- **Vencimiento:** el inicio de la fecha operativa siguiente. **Ninguna llamada empieza después**
  (I4). Se verifica al recibir el mensaje, antes de guardar el intento y otra vez justo antes de
  enviar.
- **Lo que no terminó, vence.** Una ejecución que no llegó a un resultado pasa a `expired`. No se
  arrastra al día siguiente, porque ese día ya trae su propia consulta del mismo registro.
- **`ReconcileDay`** cierra el día: vence lo que quedó abierto, recorre el catálogo y cuenta los
  registros **sin ejecución** (`missing`). Devuelve totales por estado y por proveedor, tasa de
  finalización y una muestra de ids faltantes.
- Un mensaje que llega tarde deja una ejecución `expired` con cero intentos. Así "faltante"
  significa una sola cosa: nunca planificado, o perdido.
- La conciliación informa; no replanifica.

## Consecuencias

- El atraso está acotado: nunca se acumula de un día al otro, y el peor caso de carga es
  conocido.
- Una caída larga cerca del cierre hace perder la consulta de ese día para esos registros. Queda
  contada como `expired`, por proveedor.
- Una llamada que empezó a las 23:59:59 puede terminar después del cierre. Es válido: el
  invariante habla de cuándo empieza.
- Hay **un solo desplazamiento por despliegue**. Si cada país necesitara su propio cierre, haría
  falta un calendario por proveedor; no está construido.
- Los slots que quedaron sin planificar de un día anterior no se recuperan: la conciliación los
  informa. Un registro agregado después de que pasó su slot corre desde el día siguiente.
- Recorrer el catálogo completo cuesta en proporción a N (ver mediciones en el documento de
  diseño). `SummarizeDay` es la versión barata para consultar seguido.
- Nada agenda la conciliación en este repositorio; la agenda la infraestructura (ADR 0010).

## Alternativas consideradas

- **Arrastrar lo pendiente al día siguiente.** El atraso crece sin techo cuando un proveedor
  falla seguido, y un mismo registro podría consultarse dos veces el mismo día.
- **Ventana móvil por registro ("cada 24 horas desde el último éxito").** No hay un "día" que
  cerrar ni que informar, y los horarios derivan con cada reintento.
- **Día de calendario en un huso con horario de verano.** Días de 1.380 o 1.500 minutos rompen
  el reparto en 1.440 slots dos veces al año.
- **Sin vencimiento: reintentar hasta que salga.** El atraso de hoy se suma al de mañana.
- **Replanificar automáticamente los faltantes.** Tapa el problema que la conciliación existe
  para mostrar. Se puede agregar cuando se conozcan las causas reales.
