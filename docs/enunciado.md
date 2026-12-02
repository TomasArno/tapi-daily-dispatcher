# Enunciado original del desafío

Texto del desafío tal como lo envió tapi. Es la fuente de los requisitos; `diseno.md` y
`especificacion.md` lo interpretan y completan, y los cuatro criterios de evaluación se
responden en los entregables (índice en [README.md](README.md)).

---

**Desafío técnico tapi**

Este desafío técnico está diseñado para evaluar las habilidades técnicas de un candidato a
desarrollador de software. A través de este ejercicio práctico, queremos asegurarnos de que el
candidato posee la capacidad para desarrollar aplicaciones robustas y seguras, implementando
mejores prácticas en el desarrollo de software.

## Problema

Partiendo de una base de datos que cuenta con una tabla con N registros (Ej registro: id,
proveedor, endpoint, body), y que cada registro representa una consulta que se debe realizar a
una API interna, se requiere:

- Realizar una consulta diaria para cada registro de forma automática. Las consultas deben estar
  distribuidas a lo largo del día.
- Guardar el resultado de la consulta en una base de datos.
- Contemplar el manejo de errores teniendo en cuenta que algunos se pueden reintentar y otros no.
- Evitar concurrencia a un mismo proveedor.

## Tecnología disponible

- Todo el stack de AWS.

## Consideraciones

- La tabla de registros tiene 1 millón de filas pudiendo escalar N veces.
- Todos los servicios se encuentran en la misma región y cuenta de AWS.
- La API interna a la que se realizan los llamados ejecuta dos lambdas.

## Criterios de evaluación

- Diagrama de arquitectura claro y bien documentado.
- Justificación de las decisiones arquitectónicas tomadas.
- Ciclo de Vida de Desarrollo.
- Plan de desarrollo.
