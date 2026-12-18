import ts from 'typescript';

import { bodyKeys, type SharedTypes } from './body-keys';
import type { HttpMethod } from './server-routes';
import { literalText, type Source } from './source-files';

/** A path segment the client fills in at run time. */
export const ANY = '{}';

export interface ClientCall {
  file: string;
  line: number;
  /** Null when the URL is built in a way this reader does not follow. */
  segments: string[] | null;
  urlText: string;
  /** Null when the method comes from a variable. */
  method: HttpMethod | null;
  /** Top-level keys of a JSON body; null when there is none or it is not an object written in place. */
  bodyKeys: string[] | null;
  /** The body is JSON but its keys could not be read. */
  bodyUnread: boolean;
  /** The type the client names for the answer (`apiJson<T>`). */
  expects: string | null;
}

const CALLERS = new Set(['api', 'apiJson', 'apiSend']);
/** A value pasted into a URL under one of these names is its query string. */
const QUERY_NAME = /(qs|query|querystring|search|params|suffix)$/i;
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

function constInitializer(file: ts.SourceFile, name: string): ts.Expression | null {
  let found: ts.Expression | null = null;
  const visit = (node: ts.Node) => {
    if (found) return;
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name && node.initializer) {
      const list = node.parent;
      if (ts.isVariableDeclarationList(list) && list.flags & ts.NodeFlags.Const) found = node.initializer;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/** The name a value goes by in a URL: an identifier, a property, or the function a call goes to. */
function valueName(node: ts.Expression): string {
  const target = ts.isCallExpression(node) ? node.expression : node;
  if (ts.isIdentifier(target)) return target.text;
  if (ts.isPropertyAccessExpression(target)) return target.name.text;
  return '';
}

/** A query string pasted in: named like one, or a choice between `''` and a text starting with `?` or `&`. */
function isQuery(node: ts.Expression): boolean {
  if (QUERY_NAME.test(valueName(node))) return true;
  const inner = ts.isParenthesizedExpression(node) ? node.expression : node;
  if (!ts.isConditionalExpression(inner)) return false;
  return [inner.whenTrue, inner.whenFalse].every((branch) => {
    const text = literalText(branch);
    return text !== null && (text === '' || text.startsWith('?') || text.startsWith('&'));
  });
}

/** What a const of this file holds, or what a const arrow function of it returns (its parameters filled in). */
function constValue(node: ts.Expression, file: ts.SourceFile): ts.Expression | null {
  const name = ts.isIdentifier(node) ? node.text : ts.isCallExpression(node) && ts.isIdentifier(node.expression) ? node.expression.text : null;
  if (!name) return null;
  const initializer = constInitializer(file, name);
  if (!initializer) return null;
  if (ts.isIdentifier(node)) return initializer;
  return ts.isArrowFunction(initializer) && !ts.isBlock(initializer.body) ? initializer.body : null;
}

/**
 * The URL as text with `\uE000` where a value is filled in, following consts and one-line const
 * functions of the same file two steps deep. A query string pasted in becomes `?`.
 */
function urlTemplate(node: ts.Expression, file: ts.SourceFile, depth = 0): string | null {
  const literal = literalText(node);
  if (literal !== null) return literal;
  if (depth < 2 && (ts.isIdentifier(node) || ts.isCallExpression(node))) {
    const value = constValue(node, file);
    return value ? urlTemplate(value, file, depth + 1) : null;
  }
  if (!ts.isTemplateExpression(node)) return null;
  let text = node.head.text;
  for (const span of node.templateSpans) {
    const inner = depth < 2 ? urlTemplate(span.expression, file, depth + 1) : null;
    const filler = inner !== null && inner.startsWith('/') ? inner : isQuery(span.expression) ? '?' : '\uE000';
    text += filler + span.literal.text;
  }
  return text;
}

/** One URL, or both sides of `cond ? a : b` when each is a URL of its own. */
function urlTemplates(node: ts.Expression, file: ts.SourceFile): (string | null)[] {
  const inner = ts.isParenthesizedExpression(node) ? node.expression : node;
  if (ts.isConditionalExpression(inner)) return [urlTemplate(inner.whenTrue, file), urlTemplate(inner.whenFalse, file)];
  return [urlTemplate(node, file)];
}

export function segmentsOf(template: string): string[] | null {
  const path = template.split('?')[0]!;
  // A value pasted right after a non-slash character at the very end could be a path or a query: not read.
  if (/[^/]\uE000$/.test(path) || !path.startsWith('/api/')) return null;
  return path
    .split('/')
    .filter((segment) => segment.length > 0)
    .map((segment) => (segment.includes('\uE000') ? ANY : segment));
}

interface Request {
  method: HttpMethod | null;
  body: ts.Expression | null;
  json: boolean;
}

/** What the second argument asks for. `cond ? undefined : jsonBody(...)` is both requests. */
function requestsOf(init: ts.Expression | undefined): Request[] {
  const node = init && ts.isParenthesizedExpression(init) ? init.expression : init;
  if (!node || (ts.isIdentifier(node) && node.text === 'undefined')) return [{ method: 'GET', body: null, json: false }];
  if (ts.isConditionalExpression(node)) return [...requestsOf(node.whenTrue), ...requestsOf(node.whenFalse)];
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'jsonBody') {
    const method = literalText(node.arguments[0]);
    return [{ method: method && METHODS.has(method) ? (method as HttpMethod) : null, body: node.arguments[1] ?? null, json: true }];
  }
  if (!ts.isObjectLiteralExpression(node)) return [{ method: null, body: null, json: false }];
  const request: Request = { method: 'GET', body: null, json: false };
  for (const property of node.properties) {
    if (ts.isSpreadAssignment(property)) {
      const [spread] = requestsOf(property.expression);
      if (spread && spread.method !== 'GET') request.method = spread.method;
      if (spread?.body) [request.body, request.json] = [spread.body, spread.json];
      continue;
    }
    if (!ts.isPropertyAssignment(property) || !ts.isIdentifier(property.name)) continue;
    if (property.name.text === 'method') {
      const text = literalText(property.initializer)?.toUpperCase() ?? null;
      request.method = text && METHODS.has(text) ? (text as HttpMethod) : null;
    }
    const value = property.initializer;
    if (property.name.text === 'body' && ts.isCallExpression(value) && value.expression.getText() === 'JSON.stringify') {
      [request.body, request.json] = [value.arguments[0] ?? null, true];
    }
  }
  return [request];
}

/** Every call the client makes to its own server through `api`, `apiJson`, `apiSend` or a plain `fetch('/api/...')`. */
export function extractCalls(sources: Source[], types: SharedTypes): ClientCall[] {
  const calls: ClientCall[] = [];
  for (const { path, file } of sources) {
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        const name = node.expression.text;
        const [url, init] = node.arguments;
        const templates = url ? urlTemplates(url, file) : [];
        const isFetch = name === 'fetch' && templates.some((template) => template?.startsWith('/api/'));
        if (url && (CALLERS.has(name) || isFetch)) {
          const typeArgument = node.typeArguments?.[0];
          for (const template of templates) {
            for (const request of requestsOf(init)) {
              const keys = request.json && request.body ? bodyKeys(request.body, types) : null;
              calls.push({
                file: path,
                line: file.getLineAndCharacterOfPosition(node.getStart()).line + 1,
                segments: template === null ? null : segmentsOf(template),
                urlText: url.getText().slice(0, 120),
                method: request.method,
                bodyKeys: keys ? keys.keys : null,
                bodyUnread: request.json && (!keys || !keys.complete),
                expects:
                  typeArgument && ts.isTypeReferenceNode(typeArgument) && ts.isIdentifier(typeArgument.typeName) ? typeArgument.typeName.text : null,
              });
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  return calls;
}
