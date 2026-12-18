import ts from 'typescript';

import { decoratorsOf, importsOf, importTarget, literalText, type Source } from './source-files';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'ALL';

export interface ServerRoute {
  method: HttpMethod;
  /** Segments of the full path, `:name` for a parameter and `*` for the rest of the path. */
  segments: string[];
  file: string;
  /** The `@Body()` class whose fields the client may send; null when the body is not whitelisted by a DTO. */
  bodyDto: DtoRef | null;
  /** The shared type the handler says it returns, when it names one from `@bookorbit/types`. */
  returns: string | null;
}

export interface DtoRef {
  name: string;
  file: string;
}

const METHOD_DECORATORS: Record<string, HttpMethod> = {
  Get: 'GET',
  Post: 'POST',
  Put: 'PUT',
  Patch: 'PATCH',
  Delete: 'DELETE',
  All: 'ALL',
  Sse: 'GET',
};
const GLOBAL_PREFIX = 'api/v1';

function pathsOf(args: readonly ts.Expression[], consts: Map<string, string>): string[] | null {
  const [first] = args;
  if (!first) return [''];
  const single = ts.isIdentifier(first) ? (consts.get(first.text) ?? null) : literalText(first);
  if (single !== null) return [single];
  if (ts.isArrayLiteralExpression(first)) {
    const all = first.elements.map((element) => (ts.isIdentifier(element) ? (consts.get(element.text) ?? null) : literalText(element)));
    return all.every((path): path is string => path !== null) ? all : null;
  }
  if (ts.isObjectLiteralExpression(first)) {
    const path = first.properties.find((property) => ts.isPropertyAssignment(property) && property.name.getText() === 'path');
    return path && ts.isPropertyAssignment(path) ? pathsOf([path.initializer], consts) : [''];
  }
  return null;
}

/**
 * The global prefix leaves out the Kobo and Kobo store routes (`main.ts`, `exclude`), which all
 * declare a path starting with `api/` themselves; everything else sits under `api/v1`.
 */
function fullSegments(controllerPath: string, methodPath: string): string[] {
  const joined = [controllerPath, methodPath]
    .join('/')
    .split('/')
    .filter((segment) => segment.length > 0);
  const path = joined[0] === 'api' ? joined : [...GLOBAL_PREFIX.split('/'), ...joined];
  return path.map((segment) => (segment === '(.*)' || segment.includes('*') ? '*' : segment));
}

function bodyDtoOf(method: ts.MethodDeclaration, imports: Map<string, string>, file: string): DtoRef | null {
  if (decoratorsOf(method).some((decorator) => decorator.name === 'UsePipes')) return null;
  for (const parameter of method.parameters) {
    const body = decoratorsOf(parameter).find((decorator) => decorator.name === 'Body');
    if (!body) continue;
    if (body.args.length > 0) return null;
    const type = parameter.type;
    if (!type || !ts.isTypeReferenceNode(type) || !ts.isIdentifier(type.typeName)) return null;
    const name = type.typeName.text;
    const from = imports.get(name);
    if (from === '@bookorbit/types') return null;
    return { name, file: from ? (importTarget(file, from) ?? '') : file.replace(/\.ts$/, '') };
  }
  return null;
}

function sharedReturnOf(method: ts.MethodDeclaration, imports: Map<string, string>): string | null {
  let type = method.type;
  if (type && ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName) && type.typeName.text === 'Promise') type = type.typeArguments?.[0];
  if (!type || !ts.isTypeReferenceNode(type) || !ts.isIdentifier(type.typeName)) return null;
  return imports.get(type.typeName.text) === '@bookorbit/types' ? type.typeName.text : null;
}

/** Every HTTP route the controllers declare, read from their decorators. */
export function extractRoutes(sources: Source[], consts: Map<string, string>): { routes: ServerRoute[]; unreadable: string[] } {
  const routes: ServerRoute[] = [];
  const unreadable: string[] = [];
  for (const { path, file } of sources) {
    const imports = importsOf(file);
    for (const statement of file.statements) {
      if (!ts.isClassDeclaration(statement)) continue;
      const controller = decoratorsOf(statement).find((decorator) => decorator.name === 'Controller');
      if (!controller) continue;
      const prefixes = pathsOf(controller.args, consts);
      if (!prefixes) {
        unreadable.push(`${path} ${statement.name?.text ?? '?'}`);
        continue;
      }
      for (const member of statement.members) {
        if (!ts.isMethodDeclaration(member)) continue;
        for (const decorator of decoratorsOf(member)) {
          const method = METHOD_DECORATORS[decorator.name];
          if (!method) continue;
          const paths = pathsOf(decorator.args, consts);
          if (!paths) {
            unreadable.push(`${path} ${member.name.getText()}`);
            continue;
          }
          for (const prefix of prefixes) {
            for (const methodPath of paths) {
              routes.push({
                method,
                segments: fullSegments(prefix, methodPath),
                file: path,
                bodyDto: method === 'GET' ? null : bodyDtoOf(member, imports, path),
                returns: sharedReturnOf(member, imports),
              });
            }
          }
        }
      }
    }
  }
  return { routes, unreadable };
}
