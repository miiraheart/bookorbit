import ts from 'typescript';

import type { DtoRef } from './server-routes';
import { decoratorsOf, importsOf, importTarget, literalText, type Source } from './source-files';

/**
 * Decorators that do not tell class-validator a property exists. With `forbidNonWhitelisted`, a
 * field that carries only these is refused like an unknown one; any other decorator (a built-in
 * validator, `@Allow`, `@ValidateNested`, a custom one built on `registerDecorator`) admits it.
 */
const NOT_VALIDATORS = new Set(['ApiProperty', 'ApiPropertyOptional', 'ApiHideProperty', 'Type', 'Transform', 'Expose', 'Exclude']);

interface ClassInfo {
  file: string;
  node: ts.ClassDeclaration;
  imports: Map<string, string>;
}

export class DtoIndex {
  private readonly byFile = new Map<string, ClassInfo>();
  private readonly byName = new Map<string, ClassInfo[]>();

  constructor(sources: Source[]) {
    for (const { path, file } of sources) {
      const imports = importsOf(file);
      for (const statement of file.statements) {
        if (!ts.isClassDeclaration(statement) || !statement.name) continue;
        const info = { file: path, node: statement, imports };
        this.byFile.set(`${path.replace(/\.ts$/, '')}#${statement.name.text}`, info);
        this.byName.set(statement.name.text, [...(this.byName.get(statement.name.text) ?? []), info]);
      }
    }
  }

  private find(ref: DtoRef): ClassInfo | null {
    const direct = this.byFile.get(`${ref.file}#${ref.name}`) ?? this.byFile.get(`${ref.file}/index#${ref.name}`);
    if (direct) return direct;
    const named = this.byName.get(ref.name) ?? [];
    return named.length === 1 ? named[0]! : null;
  }

  /** The fields a request body may carry for this DTO, or null when the class cannot be read. */
  fields(ref: DtoRef, seen = new Set<string>()): Set<string> | null {
    const info = this.find(ref);
    if (!info) return null;
    const key = `${info.file}#${ref.name}`;
    if (seen.has(key)) return new Set();
    seen.add(key);

    const fields = new Set<string>();
    for (const member of info.node.members) {
      if (!ts.isPropertyDeclaration(member) || !member.name) continue;
      if (decoratorsOf(member).some((decorator) => !NOT_VALIDATORS.has(decorator.name)))
        fields.add(member.name.getText().replace(/^['"]|['"]$/g, ''));
    }
    for (const clause of info.node.heritageClauses ?? []) {
      if (clause.token !== ts.SyntaxKind.ExtendsKeyword) continue;
      for (const type of clause.types) {
        const inherited = this.fromExpression(type.expression, info, seen);
        if (!inherited) return null;
        for (const field of inherited) fields.add(field);
      }
    }
    return fields;
  }

  private refOf(name: string, info: ClassInfo): DtoRef {
    const from = info.imports.get(name);
    return { name, file: from ? (importTarget(info.file, from) ?? '') : info.file.replace(/\.ts$/, '') };
  }

  /** `X`, `PartialType(X)`, `PickType(X, [...])`, `OmitType(X, [...])`, `IntersectionType(A, B, ...)`. */
  private fromExpression(expression: ts.Expression, info: ClassInfo, seen: Set<string>): Set<string> | null {
    if (ts.isIdentifier(expression)) return this.fields(this.refOf(expression.text, info), seen);
    if (!ts.isCallExpression(expression) || !ts.isIdentifier(expression.expression)) return null;
    const kind = expression.expression.text;
    const [base, keys] = expression.arguments;
    if (kind === 'PartialType' && base) return this.fromExpression(base, info, seen);
    if (kind === 'IntersectionType') {
      const all = new Set<string>();
      for (const argument of expression.arguments) {
        const part = this.fromExpression(argument, info, seen);
        if (!part) return null;
        for (const field of part) all.add(field);
      }
      return all;
    }
    if ((kind === 'PickType' || kind === 'OmitType') && base && keys) {
      const list = ts.isAsExpression(keys) ? keys.expression : keys;
      if (!ts.isArrayLiteralExpression(list)) return null;
      const named = new Set(list.elements.map((element) => literalText(element)).filter((key): key is string => key !== null));
      const parent = this.fromExpression(base, info, seen);
      if (!parent) return null;
      return new Set([...parent].filter((field) => (kind === 'PickType' ? named.has(field) : !named.has(field))));
    }
    return null;
  }
}
