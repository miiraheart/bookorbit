import { readdir, readFile } from 'fs/promises';
import { dirname, join, resolve } from 'path';
import ts from 'typescript';

export interface Source {
  /** Path relative to the repository root, with forward slashes. */
  path: string;
  file: ts.SourceFile;
}

const TEST_FILE = /(\.spec|\.test|\.e2e-spec)\.ts$|\/__tests__\/|\/test-fixtures\//;

async function listFiles(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) => {
      const full = join(root, entry.name);
      if (entry.isDirectory()) return entry.name === 'node_modules' ? Promise.resolve([]) : listFiles(full);
      return Promise.resolve([full]);
    }),
  );
  return nested.flat();
}

/** The `<script>` blocks of a single-file component, joined, so a call in `<script setup>` is read like any other. */
export function vueScript(text: string): string {
  return [...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((match) => match[1]).join('\n');
}

/** Every non-test `.ts` (and `.vue`, when asked) file under `dir`, parsed for syntax only: no program, no type checker. */
export async function parseTree(repoRoot: string, dir: string, withVue = false): Promise<Source[]> {
  const files = (await listFiles(join(repoRoot, dir))).filter(
    (file) => (file.endsWith('.ts') || (withVue && file.endsWith('.vue'))) && !file.endsWith('.d.ts'),
  );
  return Promise.all(
    files
      .map((file) =>
        file
          .slice(repoRoot.length + 1)
          .split('\\')
          .join('/'),
      )
      .filter((path) => !TEST_FILE.test(path))
      .map(async (path) => {
        const raw = await readFile(join(repoRoot, path), 'utf8');
        const text = path.endsWith('.vue') ? vueScript(raw) : raw;
        return { path, file: ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS) };
      }),
  );
}

export interface DecoratorCall {
  name: string;
  args: readonly ts.Expression[];
}

export function decoratorsOf(node: ts.Node): DecoratorCall[] {
  const decorators = ts.canHaveDecorators(node) ? (ts.getDecorators(node) ?? []) : [];
  return decorators.flatMap((decorator): DecoratorCall[] => {
    const call = decorator.expression;
    if (ts.isCallExpression(call) && ts.isIdentifier(call.expression)) return [{ name: call.expression.text, args: call.arguments }];
    if (ts.isIdentifier(call)) return [{ name: call.text, args: [] }];
    return [];
  });
}

/** A string literal or a template with no substitution; anything else is not a fixed string. */
export function literalText(node: ts.Node | undefined): string | null {
  if (!node) return null;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  return null;
}

/** Every `export const NAME = 'text'` of the given files, so a route path kept in a const can be read. */
export function stringConsts(sources: Source[]): Map<string, string> {
  const consts = new Map<string, string>();
  for (const { file } of sources) {
    for (const statement of file.statements) {
      if (!ts.isVariableStatement(statement) || !(statement.declarationList.flags & ts.NodeFlags.Const)) continue;
      for (const declaration of statement.declarationList.declarations) {
        const text = literalText(declaration.initializer);
        if (ts.isIdentifier(declaration.name) && text !== null) consts.set(declaration.name.text, text);
      }
    }
  }
  return consts;
}

/** Where a relative import in `from` points, as a repository path without extension. */
export function importTarget(from: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null;
  return resolve('/', dirname(from), specifier)
    .slice(1)
    .replace(/\.(ts|vue|js)$/, '');
}

/** Imported names of a file and the module each comes from. */
export function importsOf(file: ts.SourceFile): Map<string, string> {
  const names = new Map<string, string>();
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) names.set(element.name.text, statement.moduleSpecifier.text);
    }
    if (statement.importClause?.name) names.set(statement.importClause.name.text, statement.moduleSpecifier.text);
  }
  return names;
}
