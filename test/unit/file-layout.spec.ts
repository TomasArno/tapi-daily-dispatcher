import { readdirSync, readFileSync } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * R52: each source file has one role, and its name says which.
 *
 * - `*.types.ts` holds only interfaces and type aliases. Ports (`ports/`, `kernel/ports.ts`) are
 *   types-only files named by the business (R4), so they keep their names.
 * - `*.constants.ts` holds only constants; `*.schemas.ts` holds only Zod schemas (constants too).
 * - Any other file holds behaviour: functions and classes, with no types and no module constants.
 *   `*.utils.ts` is a behaviour file of small pure helpers shared by several modules.
 * - Entry files (process mains, CLI scripts, Lambda handlers) wire the app at the top level. They may
 *   bind composed values and declare one `main` function, but no types, no literal constants and no
 *   other functions.
 *
 * Barrels (`index.ts`), specs and numbered migrations are out of scope.
 *
 * R52 also fixes where role files live: every `*.constants.ts`, `*.types.ts`, `*.utils.ts` and
 * `*.schemas.ts` sits in a `constants/`, `types/`, `utils/` or `schemas/` folder next to the module
 * that owns it, and each of those folders holds nothing else. Ports keep their place (R4).
 * Constants shared by the whole project live in `src/shared/kernel/constants/`.
 */

const ROOT = join(import.meta.dirname, '..', '..');
const SCANNED = ['src', 'tools', join('test', 'support'), join('test', 'contracts')];

/** Lambda handler modules: their export is built at cold start, so they have no script statement. */
const LAMBDA_HANDLERS = new Set([
  'src/entrypoints/lambda/planner.ts',
  'src/entrypoints/lambda/reconcile.ts',
  'src/entrypoints/lambda/worker.ts',
]);

const NUMBERED_MIGRATION = /^src\/infrastructure\/postgres\/migrations\/\d{4}-[\w-]+\.ts$/;

type Role = 'type' | 'literal-constant' | 'binding' | 'function' | 'class' | 'script';

interface Declaration {
  readonly role: Role;
  readonly name: string;
  readonly line: number;
}

/** Lists every `.ts` file under a directory, recursively, as repo-relative POSIX paths. */
function listTypeScriptFiles(directory: string): string[] {
  return readdirSync(join(ROOT, directory), { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts'))
    .map((file) =>
      relative(ROOT, join(ROOT, directory, file))
        .split(sep)
        .join('/'),
    );
}

/** Strips `as`, `satisfies` and parentheses so `(() => x) as F` still reads as a function. */
function unwrap(expression: ts.Expression): ts.Expression {
  if (
    ts.isAsExpression(expression) ||
    ts.isSatisfiesExpression(expression) ||
    ts.isParenthesizedExpression(expression)
  ) {
    return unwrap(expression.expression);
  }

  return expression;
}

/** True when the expression is built only from literals: a value that belongs in a constants file. */
function isLiteral(expression: ts.Expression): boolean {
  const node = unwrap(expression);

  if (
    ts.isStringLiteral(node) ||
    ts.isNumericLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node) ||
    ts.isRegularExpressionLiteral(node) ||
    node.kind === ts.SyntaxKind.TrueKeyword ||
    node.kind === ts.SyntaxKind.FalseKeyword ||
    node.kind === ts.SyntaxKind.NullKeyword
  ) {
    return true;
  }

  if (ts.isPrefixUnaryExpression(node)) return isLiteral(node.operand);
  if (ts.isTemplateExpression(node))
    return node.templateSpans.every((s) => isLiteral(s.expression));
  if (ts.isArrayLiteralExpression(node)) return node.elements.every(isLiteral);

  if (ts.isObjectLiteralExpression(node)) {
    return node.properties.every((p) => ts.isPropertyAssignment(p) && isLiteral(p.initializer));
  }

  return false;
}

/** Classifies one variable declaration by what its initializer is. */
function variableRole(declaration: ts.VariableDeclaration): Role {
  const initializer = declaration.initializer;

  if (initializer === undefined) return 'binding';

  const node = unwrap(initializer);

  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return 'function';

  return isLiteral(node) ? 'literal-constant' : 'binding';
}

/** Lists the top-level declarations of a file with their role; imports and re-exports are skipped. */
function declarationsOf(path: string): Declaration[] {
  const source = ts.createSourceFile(
    path,
    readFileSync(join(ROOT, path), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const lineOf = (node: ts.Node): number =>
    source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

  return source.statements.flatMap((statement): Declaration[] => {
    if (
      ts.isImportDeclaration(statement) ||
      ts.isImportEqualsDeclaration(statement) ||
      ts.isExportDeclaration(statement) ||
      ts.isExportAssignment(statement) ||
      ts.isEmptyStatement(statement)
    ) {
      return [];
    }

    if (
      ts.isInterfaceDeclaration(statement) ||
      ts.isTypeAliasDeclaration(statement) ||
      ts.isModuleDeclaration(statement)
    ) {
      return [{ role: 'type', name: statement.name.getText(source), line: lineOf(statement) }];
    }

    if (ts.isFunctionDeclaration(statement)) {
      return [
        { role: 'function', name: statement.name?.text ?? 'default', line: lineOf(statement) },
      ];
    }

    if (ts.isClassDeclaration(statement)) {
      return [{ role: 'class', name: statement.name?.text ?? 'default', line: lineOf(statement) }];
    }

    if (ts.isEnumDeclaration(statement)) {
      return [{ role: 'literal-constant', name: statement.name.text, line: lineOf(statement) }];
    }

    if (ts.isVariableStatement(statement)) {
      return statement.declarationList.declarations.map((declaration) => ({
        role: variableRole(declaration),
        name: declaration.name.getText(source),
        line: lineOf(declaration),
      }));
    }

    return [{ role: 'script', name: '(statement)', line: lineOf(statement) }];
  });
}

/** True for files whose name or folder marks them as types-only (`*.types.ts` and ports). */
function isTypesFile(path: string): boolean {
  return (
    path.endsWith('.types.ts') || path.includes('/ports/') || path === 'src/shared/kernel/ports.ts'
  );
}

/** True for files whose name marks them as constants-only. */
function isConstantsFile(path: string): boolean {
  return path.endsWith('.constants.ts') || path.endsWith('.schemas.ts');
}

/** Describes one declaration for a failure message. */
function describeDeclaration(declaration: Declaration): string {
  return `${declaration.role} "${declaration.name}" (line ${declaration.line})`;
}

/** Returns the layout problems of one file; an empty list means it follows R52. */
function layoutProblems(path: string): string[] {
  const declarations = declarationsOf(path);
  const offending = (allowed: readonly Role[], why: string): string[] =>
    declarations
      .filter((declaration) => !allowed.includes(declaration.role))
      .map((declaration) => `${path}: ${describeDeclaration(declaration)} ${why}`);

  if (isTypesFile(path)) return offending(['type'], 'does not belong in a types file');

  if (isConstantsFile(path)) {
    return offending(['literal-constant', 'binding'], 'does not belong in a constants file');
  }

  const isEntry =
    LAMBDA_HANDLERS.has(path) || declarations.some((declaration) => declaration.role === 'script');

  if (isEntry) {
    const extraFunctions = declarations
      .filter((declaration) => declaration.role === 'function' && declaration.name !== 'main')
      .map((declaration) => `${path}: ${describeDeclaration(declaration)} belongs in a module`);

    return [
      ...offending(['script', 'binding', 'function'], 'does not belong in an entry file'),
      ...extraFunctions,
    ];
  }

  const roles = new Set(declarations.map((declaration) => declaration.role));
  const onlyTypes = roles.size > 0 && [...roles].every((role) => role === 'type');

  if (onlyTypes) return [`${path}: holds only types, so it must be named *.types.ts`];

  const onlyConstants =
    roles.size > 0 && [...roles].every((role) => role === 'literal-constant' || role === 'binding');

  if (onlyConstants) return [`${path}: holds only constants, so it must be named *.constants.ts`];

  return offending(
    ['function', 'class'],
    'belongs in a types/*.types.ts or constants/*.constants.ts file next to this one',
  );
}

/** Each role suffix and the folder, next to its module, that groups the files carrying it. */
const ROLE_FOLDERS = [
  { suffix: '.constants.ts', folder: 'constants' },
  { suffix: '.types.ts', folder: 'types' },
  { suffix: '.utils.ts', folder: 'utils' },
  { suffix: '.schemas.ts', folder: 'schemas' },
] as const;

/** A role file outside its folder, or a role folder holding anything but its own suffix. */
function placementProblem(path: string): string[] {
  const parent = path.split('/').at(-2);

  return ROLE_FOLDERS.flatMap(({ suffix, folder }) => {
    const hasSuffix = path.endsWith(suffix);
    const inFolder = parent === folder;

    if (hasSuffix && !inFolder) return [`${path}: *${suffix} belongs in a ${folder}/ folder`];
    if (!hasSuffix && inFolder) return [`${path}: a ${folder}/ folder holds only *${suffix}`];

    return [];
  });
}

const FILES = SCANNED.flatMap(listTypeScriptFiles).filter(
  (path) =>
    basename(path) !== 'index.ts' && !path.endsWith('.spec.ts') && !NUMBERED_MIGRATION.test(path),
);

describe('file layout (R52)', () => {
  it('scans the source tree', () => {
    expect(FILES.length).toBeGreaterThan(100);
  });

  it('gives every file one role, named by its suffix', () => {
    const problems = FILES.flatMap(layoutProblems);

    expect(problems, problems.join('\n')).toEqual([]);
  });

  it('keeps each role file in its folder and nothing else there', () => {
    const problems = SCANNED.flatMap(listTypeScriptFiles).flatMap(placementProblem);

    expect(problems, problems.join('\n')).toEqual([]);
  });
});
