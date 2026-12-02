---
name: write-adr
description: How to record an architecture decision in docs/adr. Use when a change picks between real alternatives, replaces an earlier decision, or moves a proposed ADR to accepted.
---

# Write an ADR

ADRs are in Spanish, like everything under `docs/`. The format is short MADR.

## When one is needed

A decision gets an ADR when there was a real alternative and the choice has a cost. A choice with
no alternative worth naming is explained in the design document.

## File

`docs/adr/NNNN-titulo-en-kebab-case.md`, with the next number. Add the row to
`docs/adr/README.md` in the same change.

## Sections

1. **Estado.** `aceptado` when the decision is implemented and covered by tests. `propuesto` when
   it is the recommendation for AWS and nothing was deployed. Include the date.
2. **Contexto.** The problem and the facts that constrain it. Quote the line of the brief
   (`docs/enunciado.md`) when the decision answers one. Service limits are cited with the figure
   and where it was checked.
3. **Decisión.** What was chosen, concrete enough to implement from.
4. **Consecuencias.** What gets better, what gets worse, and the main risk with its mitigation.
   Say which mitigations exist and which are not built.
5. **Condiciones de aceptación.** Only for `propuesto`: what has to be observed to accept it.
6. **Alternativas consideradas.** Each one with the reason it lost. The reason has to survive the
   question "and why not anyway?". If an alternative was discarded because another decision was
   open, revisit it when that decision closes.

## Writing

- Direct sentences. No selling adjectives.
- Figures come from a measurement, the feasibility calculator (`pnpm feasibility`) or official
  documentation. An estimate is labelled as an estimate.
- What was not built is stated as not built.
- The decision table in `docs/entregables/2-justificacion-de-decisiones.md` links the ADR from the row that uses the decision.

## Replacing a decision

Do not rewrite an accepted ADR to say something else. Write a new one, and mark the old one as
replaced with a link.
