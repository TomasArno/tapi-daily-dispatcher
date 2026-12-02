# 0001 — Capacidades con regla hexagonal; los servicios quedan detrás de puertos

- Estado: aceptado (2026-11-30)

## Contexto

El enunciado deja disponible "toda la tecnología de AWS" y no dice qué motor tiene la tabla de
origen. Lo difícil del problema no es ningún servicio: es la lógica de concurrencia (una sola
llamada en vuelo por proveedor, reintentos, cierre del día). Esa lógica tiene que poder probarse
miles de veces por segundo, con fallas inyectadas, sin levantar nada en la nube.

Además, la elección de servicios se quiso dejar para después de tener el comportamiento probado.

## Decisión

- El código se organiza por **capacidad de negocio**, no por capa técnica: `catalog`, `planning`,
  `dispatch`, `reconciliation`. Dentro de cada una: `domain/` (reglas puras),
  `application/ports/` (lo que necesita del mundo) y `application/use-cases/`.
- Las dependencias apuntan hacia adentro. Dominio y aplicación no importan paquetes de npm,
  módulos de Node ni adaptadores. Una capacidad usa a otra solo por su `index.ts`.
- El puerto pertenece a quien lo usa y se nombra por la necesidad (`ExecutionQueue`,
  `ProviderLeaseStore`), nunca por la tecnología.
- Elegir un servicio es escribir un adaptador. Un adaptador se acepta cuando pasa la **suite de
  contrato** de su puerto (`test/contracts`), la misma que pasan los adaptadores en memoria.
- Composición manual en `src/entrypoints/composition`. Sin contenedor de inyección y sin ORM: el
  SQL que sostiene la concurrencia se lee tal cual corre.
- Las reglas R1–R3 se verifican con lint (`no-restricted-imports`); no dependen de revisión.

## Consecuencias

- Los mismos casos de uso corren en cuatro armados distintos: en memoria (tests y simulador),
  Postgres + ElasticMQ (Docker), proceso de larga vida y handler de Lambda.
- Cambiar PostgreSQL por DynamoDB, o Fargate por Lambda, no toca dominio ni casos de uso
  (ADR 0010 y 0011 lo aprovechan para dejar esas decisiones como propuestas).
- Costo: más archivos y una indirección por cada dependencia externa. Para un sistema de este
  tamaño es más ceremonia que la mínima necesaria; se paga a cambio de poder simular.
- Riesgo: un adaptador en memoria que no se comporta como el servicio real da una confianza
  falsa. La cola en memoria imita lo que el diseño usa de SQS FIFO (bloqueo por grupo,
  visibilidad, contador de recepciones, ventana de deduplicación, descarte), y la misma suite
  corre contra ElasticMQ. Contra SQS real todavía no corrió nada.

## Alternativas consideradas

- **Handlers de Lambda que usan el SDK directamente.** Es lo más corto de escribir. Deja la
  lógica de exclusión mezclada con llamadas a SQS y a la base, y solo se puede probar contra
  servicios reales o con mocks del SDK. Descartada.
- **Capas técnicas (`controllers/`, `services/`, `repositories/`).** Un cambio en reintentos
  toca todas las carpetas, y nada impide que un repositorio decida política. Descartada.
- **Framework con inyección de dependencias (NestJS).** Suma tiempo de arranque en frío y
  esconde el grafo de dependencias, sin aportar nada a cuatro procesos chicos. Descartada.
- **Orquestar con Step Functions y dejar la lógica en la definición de estados.** La máquina de
  estados quedaría en un lenguaje que no se puede probar con tests de propiedades. Ver ADR 0009.
