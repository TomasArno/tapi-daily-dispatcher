# tapi-daily-dispatcher

Respuesta al [desafío técnico de tapi](docs/enunciado.md): un despachador que hace una consulta por
día a una API interna por cada registro de una tabla, repartidas a lo largo del día, con reintentos
según el tipo de error y sin dos llamadas simultáneas al mismo proveedor.

## Entregables

Un documento por cada criterio de evaluación del enunciado:

1. [Diagrama de arquitectura](docs/entregables/1-diagrama-de-arquitectura.md)
2. [Justificación de las decisiones](docs/entregables/2-justificacion-de-decisiones.md)
3. [Ciclo de vida de desarrollo](docs/entregables/3-ciclo-de-vida-de-desarrollo.md)
4. [Plan de desarrollo](docs/entregables/4-plan-de-desarrollo.md)

El [índice de la entrega](docs/README.md) dice dónde se responde cada punto del enunciado y qué
tiene el resto de la documentación: diseño, especificación, ADR y reglas de arquitectura.

## Para qué está el código

El enunciado no pide código. Este prototipo lleva el diseño a algo concreto, desarrollado con las
prácticas que describe el ciclo de vida, y sirve para comprobar que las decisiones se sostienen.

- Implementa el planner, el worker y el reconciler, que corresponden a las etapas 2 y 3 del
  [plan](docs/entregables/4-plan-de-desarrollo.md#2-etapas). Corre en Docker con Postgres y un
  emulador de SQS. La parte de AWS es una propuesta y no está deployada.
- El dominio no depende de ningún servicio. Cada port tiene un adapter en memoria y uno real, y los
  dos pasan los mismos contract tests.
- Un simulador determinista corre días completos con fallas inyectadas (workers que mueren,
  mensajes duplicados, proveedores caídos o saturados) y verifica en cada corrida los invariantes de
  la [especificación](docs/especificacion.md#3-invariantes).
- El CI corre lint, tipos, tests unitarios, de integración y end-to-end, el simulador, el escaneo de
  secretos y la auditoría de dependencias. El lint también hace cumplir las
  [reglas de arquitectura](docs/reglas-de-arquitectura.md).

## Cómo correrlo

Hace falta Node 22, pnpm y Docker. `pnpm gate` no necesita Docker.

```sh
pnpm install
pnpm gate               # lint, formato, tipos, tests unitarios y build
pnpm stack:up           # Postgres y ElasticMQ
pnpm test:integration   # adapters contra los servicios reales
pnpm test:e2e           # un día completo
pnpm stack:down
pnpm demo               # el sistema entero en Docker, con fallas por proveedor
pnpm simulate           # todas las fallas a la vez, con los invariantes como chequeo
```

Si el puerto 5432 está ocupado, se cambian `POSTGRES_PORT` y `DATABASE_URL` en un `.env`.
[.env.example](.env.example) tiene todas las variables con sus valores por defecto.

[CLAUDE.md](CLAUDE.md) reúne las reglas del código que son fáciles de romper y los comportamientos
que parecen bugs y no lo son. [.claude/skills](.claude/skills) tiene los pasos para los cambios
que se repiten.
