import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

/**
 * The layer rules R1-R3 and R11 live in eslint.config.js. A misconfigured block (for example a
 * later block replacing the patterns of an earlier one for the same file) would let every import
 * through and the lint would stay green forever. These cases prove each rule still rejects what it
 * must, and still accepts what it must not reject. Nothing is written to disk: the probe files are
 * linted from memory at paths inside the real layers.
 */

const BOUNDARY_RULES = new Set([
  'no-restricted-imports',
  'no-restricted-properties',
  'no-restricted-syntax',
]);

interface Probe {
  readonly name: string;
  readonly path: string;
  readonly code: string;
  /** One entry per expected violation: the line and a fragment of the rule's message. */
  readonly violations: readonly { readonly line: number; readonly message: string }[];
}

const PROBES: readonly Probe[] = [
  {
    name: 'domain rejects packages, outer layers, other slices internals, wall-clock time and import()',
    path: 'src/dispatch/domain/lint-probe.ts',
    code: [
      "import pg from 'pg';",
      "import { a } from '../../infrastructure/postgres/index.js';",
      "import { b } from '../../reconciliation/domain/day-report.js';",
      'export const values = [pg, a, b, Date.now()];',
      "export const lazy = import('./execution.js');",
    ].join('\n'),
    violations: [
      { line: 1, message: 'R1' },
      { line: 2, message: 'R1' },
      { line: 3, message: 'R3' },
      { line: 4, message: 'R11' },
      { line: 5, message: 'dynamic import' },
    ],
  },
  {
    name: 'application rejects node builtins, adapters, other slices internals and Math.random',
    path: 'src/planning/application/lint-probe.ts',
    code: [
      "import { readFileSync } from 'node:fs';",
      "import { c } from '../../infrastructure/sqs/index.js';",
      "import type { Execution } from '../../dispatch/domain/execution.js';",
      'export type E = Execution;',
      'export const values = [readFileSync, c, Math.random()];',
    ].join('\n'),
    violations: [
      { line: 1, message: 'R2' },
      { line: 2, message: 'R2' },
      { line: 3, message: 'R3' },
      { line: 5, message: 'R11' },
    ],
  },
  {
    name: 'dispatch must not depend on planning',
    path: 'src/dispatch/application/lint-probe.ts',
    code: [
      "import { SLOTS_PER_DAY } from '../../planning/index.js';",
      'export const n = SLOTS_PER_DAY;',
    ].join('\n'),
    violations: [{ line: 1, message: 'planning -> dispatch' }],
  },
  {
    name: 'the shared kernel rejects packages like a domain',
    path: 'src/shared/kernel/lint-probe.ts',
    code: ["import { z } from 'zod';", 'export const schema = z;'].join('\n'),
    violations: [{ line: 1, message: 'R1' }],
  },
  {
    name: 'adapters reach slices only through their barrels',
    path: 'src/infrastructure/lint-probe.ts',
    code: [
      "import { Execution } from '../dispatch/domain/execution.js';",
      'export const values = [Execution];',
    ].join('\n'),
    violations: [{ line: 1, message: 'R3' }],
  },
  {
    name: 'production code rejects chained type assertions; tests may use them for fakes',
    path: 'src/infrastructure/lint-probe.ts',
    code: ['export const n = 1 as unknown as string;'].join('\n'),
    violations: [{ line: 1, message: 'R37' }],
  },
  {
    name: 'allowed: a chained assertion in a spec',
    path: 'src/infrastructure/lint-probe.spec.ts',
    code: ['export const n = 1 as unknown as string;'].join('\n'),
    violations: [],
  },
  {
    name: 'allowed: domain imports its own files and the kernel',
    path: 'src/reconciliation/domain/lint-probe.ts',
    code: [
      "import { completionRate } from './day-report.js';",
      "import { ok } from '../../shared/kernel/index.js';",
      'export const values = [completionRate, ok];',
    ].join('\n'),
    violations: [],
  },
  {
    name: 'allowed: application imports another slice through its barrel',
    path: 'src/reconciliation/application/lint-probe.ts',
    code: [
      "import type { ExecutionStore } from '../../dispatch/index.js';",
      'export type S = ExecutionStore;',
    ].join('\n'),
    violations: [],
  },
  {
    name: 'allowed: adapters use wall-clock time, randomness and packages',
    path: 'src/infrastructure/lint-probe.ts',
    code: [
      "import pg from 'pg';",
      "import { Execution } from '../dispatch/index.js';",
      'export const values = [pg, Execution, Date.now(), Math.random()];',
    ].join('\n'),
    violations: [],
  },
];

describe('architecture boundaries enforced by lint (R1, R2, R3, R11)', () => {
  let eslint: ESLint;

  beforeAll(() => {
    // The probes do not exist on disk, so the type-aware parser serves them from its default
    // project instead of tsconfig.json. The layer rules themselves come from eslint.config.js.
    eslint = new ESLint({
      overrideConfig: {
        languageOptions: {
          parserOptions: {
            projectService: { allowDefaultProject: [...new Set(PROBES.map((p) => p.path))] },
          },
        },
      },
    });
  });

  it.each(PROBES)(
    '$name',
    async ({ path, code, violations }) => {
      const [result] = await eslint.lintText(code, { filePath: path });
      const found = (result?.messages ?? [])
        .filter((m) => m.ruleId !== null && BOUNDARY_RULES.has(m.ruleId))
        .map((m) => ({ line: m.line, message: m.message }));

      expect(found).toHaveLength(violations.length);

      for (const expected of violations) {
        const hit = found.some(
          (f) => f.line === expected.line && f.message.includes(expected.message),
        );

        expect(hit, `line ${expected.line} should be reported for ${expected.message}`).toBe(true);
      }
    },
    60_000,
  );
});
