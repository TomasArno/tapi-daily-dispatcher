# 0008. Verificación con contract tests por port y un simulador determinista

- Estado: aceptado (2026-11-30)

## Contexto

Los errores que importan en este sistema son de concurrencia y de tiempo: una redelivery justo
cuando vence un lease, una escritura lenta un instante antes del cierre del día, un registro que
cambia de proveedor a mitad de una llamada. No aparecen en tests de ejemplo porque nadie piensa el
ejemplo, y no se reproducen contra servicios reales porque dependen del orden exacto de los eventos.

Por otro lado, ADR 0001 apoya todo en adapters en memoria. Si un adapter en memoria se comporta
distinto que el real, los tests prueban otro sistema.

## Decisión

- **Contract tests por port** (`test/contracts`), parametrizados. Los corren todos los adapters de
  ese port: en memoria en `pnpm test`; Postgres, ElasticMQ y HTTP en `pnpm test:integration`. Un
  adapter nuevo se acepta cuando los pasa.
- **Simulador determinista** (`tools/simulator`): ejecuta días operativos completos con los use cases
  reales, adapters en memoria, **reloj virtual** y **semilla**. Inyecta caídas del worker antes,
  durante y después de la llamada, redeliveries, ticks duplicados y perdidos, cortes y throttling de
  proveedores, bajas y cambios de proveedor, y bases lentas.
- Los invariantes I1–I6 los verifican **observadores externos**, que miran lo que vio el mock de la
  API interna y lo que quedó guardado, no el estado interno de los use cases.
- **Tests de sabotaje:** se rompe una barrera por vez (la cola ignora message groups, el lease
  siempre se concede, la base ignora versiones) y se exige que el invariante correspondiente
  se ponga en rojo. Un verificador que no puede fallar no verifica.
- **Tests de propiedades** (`fast-check`) generan escenarios, políticas y mezclas de fallas. Una
  falla imprime el escenario como JSON para repetirla con `pnpm simulate`.
- El tiempo y el azar entran por ports (`Clock`, `Random`); lint prohíbe `Date.now()` y
  `Math.random()` fuera de infraestructura. Sin esa regla no hay simulación.
- El test e2e usa un mock de la API interna que **cuenta él mismo** las llamadas in-flight por
  proveedor.

## Consecuencias

- El simulador encontró dos errores reales que los tests unitarios no veían, ambos con test de
  regresión en `test/unit/invariants-regressions.spec.ts`:
  - tras un cambio de proveedor y una redelivery se verificaba el lease del proveedor nuevo, y el
    intento 2 arrancaba con el intento 1 todavía en curso (I3);
  - un guardado lento justo antes del cierre dejaba salir una llamada después del vencimiento (I4).
- El límite conocido de I1 (ADR 0004) está reproducido como escenario, no solo descripto.
- La fidelidad tiene techo: el simulador prueba la lógica contra un **modelo** de SQS FIFO.
  ElasticMQ es otro modelo. Ninguno es SQS; la primera corrida contra el servicio real es parte de la
  etapa 4 del plan de desarrollo.
- Hay casi tantas líneas de test como de código. Es deliberado para la lógica de exclusión; no lo
  sería para un CRUD.
- No hay ningún load test. Las cifras de capacidad salen del modelo de factibilidad y de mediciones
  puntuales en local.

## Alternativas consideradas

- **Solo tests unitarios e integración.** Cubren lo que uno imagina. Los dos errores de arriba
  pasaban esa batería.
- **Tests e2e contra LocalStack como única red.** Lentos, no deterministas y sin forma de matar un
  worker en un punto exacto.
- **Modelo formal (TLA+).** Más fuerte para validar el diseño, pero verifica el modelo y no el
  código, y no entraba en el tiempo disponible. Sería el paso siguiente para la exclusión con
  concurrencia mayor a 1.
- **Caos sobre infraestructura real.** Complementa, no reemplaza: llega tarde y no se puede repetir
  con la misma semilla. Queda para la etapa 5 del plan (carga y fallas).
