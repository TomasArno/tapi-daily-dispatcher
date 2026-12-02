import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    passWithNoTests: true,
    projects: [
      {
        test: {
          name: 'unit',
          environment: 'node',
          include: [
            'src/**/*.spec.ts',
            'tools/**/*.spec.ts',
            'test/contracts/**/*.spec.ts',
            'test/unit/**/*.spec.ts',
          ],
        },
      },
      {
        test: {
          name: 'integration',
          environment: 'node',
          include: ['test/integration/**/*.spec.ts'],
          testTimeout: 30000,
          fileParallelism: false,
        },
      },
      {
        test: {
          name: 'e2e',
          environment: 'node',
          include: ['test/e2e/**/*.spec.ts'],
          testTimeout: 120000,
          fileParallelism: false,
        },
      },
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: ['src/**/*.ts'],
      exclude: ['**/*.spec.ts', 'src/entrypoints/**/main.ts', '**/index.ts'],
      // Only the layers the unit project is meant to cover have a floor. The Postgres and SQS
      // adapters are exercised by the integration project, which this report does not see.
      thresholds: {
        'src/*/domain/**': { statements: 90, branches: 85, functions: 85, lines: 90 },
        'src/*/application/**': { statements: 90, branches: 78, functions: 90, lines: 90 },
      },
    },
  },
});
