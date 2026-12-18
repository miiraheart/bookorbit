import ts from 'typescript';

import type { Source } from './source-files';

export interface Keys {
  keys: string[];
  /** False when some keys could not be read (a spread of something unknown, a computed name). */
  complete: boolean;
}

/** Property names of the interfaces and object types in `packages/types`, following `extends` and `&`. */
export class SharedTypes {
  private readonly declarations = new Map<string, ts.InterfaceDeclaration | ts.TypeAliasDeclaration>();

  constructor(sources: Source[]) {
    for (const { file } of sources) {
      for (const statement of file.statements) {
        if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) this.declarations.set(statement.name.text, statement);
      }
    }
  }

  keysOf(name: string, depth = 0): Keys | null {
    const declaration = this.declarations.get(name);
    if (!declaration || depth > 5) return null;
    if (ts.isTypeAliasDeclaration(declaration)) return this.keysOfType(declaration.type, depth);
    const own = this.members(declaration.members);
    for (const clause of declaration.heritageClauses ?? []) {
      for (const type of clause.types) {
        const parent = ts.isIdentifier(type.expression) ? this.keysOf(type.expression.text, depth + 1) : null;
        if (!parent) return { keys: own.keys, complete: false };
        own.keys.push(...parent.keys);
        own.complete &&= parent.complete;
      }
    }
    return own;
  }

  private keysOfType(type: ts.TypeNode, depth: number): Keys | null {
    if (ts.isTypeLiteralNode(type)) return this.members(type.members);
    if (ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName) && !type.typeArguments) return this.keysOf(type.typeName.text, depth + 1);
    if (ts.isIntersectionTypeNode(type)) {
      const all: Keys = { keys: [], complete: true };
      for (const part of type.types) {
        const keys = this.keysOfType(part, depth + 1);
        if (!keys) return null;
        all.keys.push(...keys.keys);
        all.complete &&= keys.complete;
      }
      return all;
    }
    return null;
  }

  private members(members: ts.NodeArray<ts.TypeElement>): Keys {
    const keys: string[] = [];
    let complete = true;
    for (const member of members) {
      if (ts.isPropertySignature(member) && (ts.isIdentifier(member.name) || ts.isStringLiteral(member.name))) keys.push(member.name.text);
      else complete = false;
    }
    return { keys, complete };
  }
}

/** The type a body variable is declared with: a parameter, a `const` with a type, or `satisfies`. */
function declaredTypeName(name: string, from: ts.Node): string | null {
  for (let scope: ts.Node | undefined = from; scope; scope = scope.parent) {
    if (ts.isFunctionLike(scope)) {
      for (const parameter of scope.parameters) {
        if (ts.isIdentifier(parameter.name) && parameter.name.text === name) return typeName(parameter.type);
      }
    }
    if (ts.isBlock(scope) || ts.isSourceFile(scope)) {
      for (const statement of scope.statements) {
        if (!ts.isVariableStatement(statement)) continue;
        for (const declaration of statement.declarationList.declarations) {
          if (!ts.isIdentifier(declaration.name) || declaration.name.text !== name) continue;
          if (declaration.type) return typeName(declaration.type);
          const value = declaration.initializer;
          if (value && ts.isSatisfiesExpression(value)) return typeName(value.type);
          return null;
        }
      }
    }
  }
  return null;
}

function typeName(type: ts.TypeNode | undefined): string | null {
  return type && ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName) ? type.typeName.text : null;
}

/** The top-level keys of a JSON body: an object written in place, or a variable of a shared type. */
export function bodyKeys(node: ts.Expression, types: SharedTypes): Keys | null {
  const expression = ts.isParenthesizedExpression(node) ? node.expression : node;
  if (ts.isIdentifier(expression)) {
    const name = declaredTypeName(expression.text, expression);
    return name ? types.keysOf(name) : null;
  }
  if (ts.isAsExpression(expression) || ts.isSatisfiesExpression(expression)) {
    const name = typeName(expression.type);
    return name ? types.keysOf(name) : bodyKeys(expression.expression, types);
  }
  if (!ts.isObjectLiteralExpression(expression)) return null;
  const keys: string[] = [];
  let complete = true;
  for (const property of expression.properties) {
    if (ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property) || ts.isMethodDeclaration(property)) {
      const name = property.name;
      if (ts.isIdentifier(name) || ts.isStringLiteral(name)) keys.push(name.text);
      else complete = false;
      continue;
    }
    if (ts.isSpreadAssignment(property)) {
      const spread = ts.isParenthesizedExpression(property.expression) ? property.expression.expression : property.expression;
      const branches = ts.isConditionalExpression(spread)
        ? [spread.whenTrue, spread.whenFalse]
        : ts.isBinaryExpression(spread) && spread.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
          ? [spread.right]
          : [spread];
      for (const branch of branches) {
        const inner = bodyKeys(branch, types);
        if (inner) keys.push(...inner.keys);
        if (!inner || !inner.complete) complete = false;
      }
    }
  }
  return { keys, complete };
}
