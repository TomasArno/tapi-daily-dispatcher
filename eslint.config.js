// @ts-check
import eslint from '@eslint/js';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';
import jsdoc from 'eslint-plugin-jsdoc';
import stylistic from '@stylistic/eslint-plugin';

const SLICES = ['catalog', 'planning', 'dispatch', 'reconciliation'];

const R1 = 'domain is pure: no framework, SDK, I/O or outer-layer imports (architecture rule R1)';
const R2 = 'application depends only on domain and ports (architecture rule R2)';
const R3 = 'import another slice only through its index.ts barrel (architecture rule R3)';
const R11 = 'time and randomness enter through the Clock and Random ports (architecture rule R11)';

const DYNAMIC_IMPORT =
  'no dynamic import() here: it would bypass the layer boundaries (architecture rules R1/R2)';

/** R11 as syntax selectors; repeated in the inner-layer block, which also bans import(). */
const R11_SYNTAX = [
  { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: R11 },
  { selector: "CallExpression[callee.name='Date']", message: R11 },
];

const R37_CHAIN =
  'no chained assertions (x as unknown as T): narrow with a type guard, satisfies or one justified assertion (architecture rule R37, house rule DOM-10)';
/** R37: `x as unknown as T` is never allowed; repeated in every block that sets no-restricted-syntax. */
const CHAIN_SYNTAX = { selector: 'TSAsExpression > TSAsExpression', message: R37_CHAIN };

const R27 = 'use the in-memory adapters instead of mocking repo modules (architecture rule R27)';
/** R27 as property selectors; repeated in every block that sets no-restricted-properties. */
const VI_MOCK = [
  { object: 'vi', property: 'mock', message: R27 },
  { object: 'vi', property: 'doMock', message: R27 },
];

/** R11: wall-clock time and Math.random only where adapters and processes live. */
/** @type {import("eslint").Linter.Config} */
const r11Block = {
  files: ['**/*.ts', '**/*.js'],
  ignores: ['src/infrastructure/**', 'src/entrypoints/**', 'tools/**', 'test/**'],
  rules: {
    'no-restricted-properties': [
      'error',
      { object: 'Date', property: 'now', message: R11 },
      { object: 'Math', property: 'random', message: R11 },
      { object: 'performance', property: 'now', message: R11 },
      ...VI_MOCK,
    ],
    'no-restricted-syntax': ['error', ...R11_SYNTAX, CHAIN_SYNTAX],
  },
};

const OUTER_FILES = [
  'src/infrastructure/**/*.ts',
  'src/entrypoints/**/*.ts',
  'tools/**/*.ts',
  'test/**/*.ts',
];
const TEST_FILES = ['**/*.spec.ts', 'test/**'];

/** Files r11Block ignores (adapters, entrypoints, tools, tests) may use the clock; never vi.mock. */
/** @type {import("eslint").Linter.Config} */
const outerFilesBlock = {
  files: OUTER_FILES,
  rules: { 'no-restricted-properties': ['error', ...VI_MOCK] },
};

/** The chained-assertion ban for those files, tests excluded (DOM-10 is about production code). */
/** @type {import("eslint").Linter.Config} */
const outerSyntaxBlock = {
  files: OUTER_FILES,
  ignores: TEST_FILES,
  rules: { 'no-restricted-syntax': ['error', CHAIN_SYNTAX] },
};

/**
 * Specs inside the slices keep R11 but, like every test, may build fakes with a chained assertion.
 * Placed after r11Block so it replaces that block's no-restricted-syntax for spec files only.
 */
/** @type {import("eslint").Linter.Config} */
const sliceSpecSyntaxBlock = {
  files: ['**/*.spec.ts'],
  ignores: ['src/infrastructure/**', 'src/entrypoints/**', 'tools/**', 'test/**'],
  rules: { 'no-restricted-syntax': ['error', ...R11_SYNTAX] },
};

/**
 * R1/R2 for `import()`: `no-restricted-imports` only sees static imports. Same files as the import
 * restrictions (domain, application, kernel; specs excluded). Carries the R11 selectors too, since
 * a later `no-restricted-syntax` entry replaces an earlier one for the same file.
 */
/** @type {import("eslint").Linter.Config} */
const innerLayerSyntaxBlock = {
  files: [
    ...SLICES.flatMap((slice) => [
      `src/${slice}/domain/**/*.ts`,
      `src/${slice}/application/**/*.ts`,
    ]),
    'src/shared/kernel/**/*.ts',
  ],
  ignores: ['**/*.spec.ts'],
  rules: {
    'no-restricted-syntax': [
      'error',
      ...R11_SYNTAX,
      CHAIN_SYNTAX,
      { selector: 'ImportExpression', message: DYNAMIC_IMPORT },
    ],
  },
};

/** Any bare specifier (package or node builtin, incl. "node:*") is forbidden in this layer. */
/** @param {string} message @returns {Pattern[]} */
const barePatterns = (message) => [{ regex: '^[^.]', message }];

/** Outer-layer imports forbidden in the domain layer. */
const domainPatterns = () => [
  {
    group: ['**/application/**', '**/infrastructure/**', '**/entrypoints/**'],
    message: R1,
  },
  ...barePatterns(R1),
];

/** Outer-layer imports forbidden in the application layer. */
const applicationPatterns = () => [
  {
    group: ['**/infrastructure/**', '**/entrypoints/**'],
    message: R2,
  },
  ...barePatterns(R2),
];

/** R3: other slices' internals (domain/application) are off limits. */
/** @param {string[]} slices @returns {Pattern[]} */
const crossSlicePatterns = (slices) =>
  slices.map((slice) => ({
    group: [`**/${slice}/domain/**`, `**/${slice}/application/**`],
    message: R3,
  }));

/** R3: the dependency between slices runs one way, planning -> dispatch. */
const dispatchPatterns = () => [
  {
    group: ['**/planning/**', '**/planning/index.js'],
    message:
      'dispatch must not depend on planning: the dependency runs planning -> dispatch (architecture rule R3)',
  },
];

/** Union helper: a file gets every restriction that applies to it, in one rule entry. */
/** @typedef {{ group?: string[], regex?: string, message: string }} Pattern */

/** @param {Pattern[][]} lists @returns {Pattern[]} */
const union = (...lists) => lists.flat();

/** @param {Pattern[]} patterns */
const restrictImports = (patterns) => ({
  'no-restricted-imports': /** @type {['error', { patterns: Pattern[] }]} */ ([
    'error',
    { patterns },
  ]),
});

const SPEC = ['**/*.spec.ts'];

/** @type {import("eslint").Linter.Config[]} */
const sliceBlocks = [];

for (const slice of SLICES) {
  const others = SLICES.filter((s) => s !== slice);
  const arq10 = slice === 'dispatch' ? dispatchPatterns() : [];

  // Domain layer (non-spec): R1 + R3 for other slices.
  sliceBlocks.push({
    files: [`src/${slice}/domain/**/*.ts`],
    ignores: SPEC,
    rules: restrictImports(union(domainPatterns(), crossSlicePatterns(others), arq10)),
  });
  // Domain specs: only R3 (specs may use test frameworks and node APIs).
  sliceBlocks.push({
    files: [`src/${slice}/domain/**/*.spec.ts`],
    rules: restrictImports(union(crossSlicePatterns(others), arq10)),
  });
  // Application layer (non-spec): R2 + R3.
  sliceBlocks.push({
    files: [`src/${slice}/application/**/*.ts`],
    ignores: SPEC,
    rules: restrictImports(union(applicationPatterns(), crossSlicePatterns(others), arq10)),
  });
  sliceBlocks.push({
    files: [`src/${slice}/application/**/*.spec.ts`],
    rules: restrictImports(union(crossSlicePatterns(others), arq10)),
  });
  // Rest of the slice (barrel, etc.): R3 for other slices.
  sliceBlocks.push({
    files: [`src/${slice}/**/*.ts`],
    ignores: [`src/${slice}/domain/**`, `src/${slice}/application/**`],
    rules: restrictImports(union(crossSlicePatterns(others), arq10)),
  });
}

const otherBlocks = [
  // Shared kernel: same as domain (R1) plus R3 for all slices.
  {
    files: ['src/shared/kernel/**/*.ts'],
    ignores: SPEC,
    rules: restrictImports(union(domainPatterns(), crossSlicePatterns(SLICES))),
  },
  {
    files: ['src/shared/kernel/**/*.spec.ts'],
    rules: restrictImports(crossSlicePatterns(SLICES)),
  },
  // Everything else (infrastructure, entrypoints, tests, tools): R3 for all slices.
  {
    files: ['src/**/*.ts', 'test/**/*.ts', 'tools/**/*.ts'],
    ignores: [...SLICES.map((s) => `src/${s}/**`), 'src/shared/kernel/**'],
    rules: restrictImports(crossSlicePatterns(SLICES)),
  },
];

/**
 * R51: every named function, method, class and port signature carries an English JSDoc summary.
 * Types live in TypeScript, so JSDoc tags carry no types; tags that are present must be correct.
 * Specs are exempt: their `describe`/`it` titles already document each case.
 */
/** @type {import("eslint").Linter.Config} */
const jsdocBlock = {
  files: ['**/*.ts'],
  ignores: SPEC,
  plugins: { jsdoc },
  settings: { jsdoc: { mode: 'typescript' } },
  rules: {
    'jsdoc/require-jsdoc': [
      'error',
      {
        publicOnly: false,
        checkConstructors: false,
        checkGetters: true,
        checkSetters: true,
        require: {
          FunctionDeclaration: true,
          MethodDefinition: true,
          ClassDeclaration: true,
          ArrowFunctionExpression: false,
          FunctionExpression: false,
        },
        contexts: [
          'VariableDeclaration > VariableDeclarator > ArrowFunctionExpression',
          'VariableDeclaration > VariableDeclarator > FunctionExpression',
          'TSInterfaceDeclaration TSMethodSignature',
          'TSInterfaceDeclaration TSPropertySignature[typeAnnotation.typeAnnotation.type="TSFunctionType"]',
        ],
      },
    ],
    'jsdoc/require-description': ['error', { contexts: ['any'] }],
    'jsdoc/no-types': 'error',
    'jsdoc/no-blank-blocks': 'error',
    'jsdoc/no-blank-block-descriptions': 'error',
    'jsdoc/check-param-names': ['error', { checkDestructured: false }],
    'jsdoc/check-tag-names': ['error', { typed: true }],
    'jsdoc/check-alignment': 'error',
    'jsdoc/require-param-description': 'error',
    'jsdoc/require-returns-description': 'error',
    'jsdoc/require-hyphen-before-param-description': ['error', 'always'],
    'jsdoc/empty-tags': 'error',
    'jsdoc/multiline-blocks': 'error',
  },
};

/**
 * Blank lines that split a function into its steps. Prettier keeps blank lines but never adds
 * them, so without this a long function reads as one block.
 */
/** @type {import("eslint").Linter.Config} */
const spacingBlock = {
  files: ['**/*.ts', '**/*.js'],
  plugins: { '@stylistic': stylistic },
  rules: {
    '@stylistic/padding-line-between-statements': [
      'error',
      // Declarations first, then the code that uses them.
      { blankLine: 'always', prev: ['const', 'let'], next: '*' },
      { blankLine: 'any', prev: ['const', 'let'], next: ['const', 'let'] },
      // A multi-line block (if, for, try, switch, function) stands apart from its neighbours.
      { blankLine: 'always', prev: '*', next: 'multiline-block-like' },
      { blankLine: 'always', prev: 'multiline-block-like', next: '*' },
      // A guard clause, braced or not, ends its group; consecutive guards may stay together.
      { blankLine: 'always', prev: 'if', next: '*' },
      { blankLine: 'any', prev: 'if', next: 'if' },
      // The result of a function is easy to spot.
      { blankLine: 'always', prev: '*', next: 'return' },
    ],
    '@stylistic/lines-between-class-members': ['error', 'always', { exceptAfterSingleLine: true }],
  },
};

// Later blocks override earlier ones for the same file, so the generic R3 block for
// slice-less files comes first and each specific block already carries its full union.
export default defineConfig(
  { ignores: ['dist/**', 'dist-tools/**', 'coverage/**', 'node_modules/**'] },
  eslint.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
  {
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      // Numbers in messages are safe to interpolate; objects, null and undefined still are not.
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      // `() => logger.info(...)` is a callback, not a value; assigning a void result still fails.
      '@typescript-eslint/no-confusing-void-expression': ['error', { ignoreArrowShorthand: true }],
      'no-console': 'error',
      // R41: no loose TODO/FIXME/XXX markers; pending work goes to the "No construido" section.
      'no-warning-comments': ['error', { terms: ['todo', 'fixme', 'xxx'], location: 'start' }],
    },
  },
  {
    files: ['**/*.ts'],
    rules: {
      // R37: no `!` non-null assertions.
      '@typescript-eslint/no-non-null-assertion': 'error',
    },
  },
  {
    files: ['tools/**/*.ts', 'src/entrypoints/cli/**/*.ts'],
    rules: { 'no-console': 'off' },
  },
  r11Block,
  sliceSpecSyntaxBlock,
  innerLayerSyntaxBlock,
  outerFilesBlock,
  outerSyntaxBlock,
  ...otherBlocks,
  ...sliceBlocks,
  jsdocBlock,
  prettier,
  spacingBlock,
);
