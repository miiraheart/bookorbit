import ts from 'typescript';

import { SharedTypes } from './body-keys';
import { extractCalls } from './client-calls';
import { checkContract } from './contract';
import { DtoIndex } from './dto-fields';
import { extractRoutes } from './server-routes';
import { stringConsts, vueScript, type Source } from './source-files';

function source(path: string, text: string): Source {
  return { path, file: ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS) };
}

const server = [
  source('server/src/modules/shelf/shelf.constants.ts', `export const SHELF_ROUTE = 'shelves';`),
  source(
    'server/src/modules/shelf/dto/shelf.dto.ts',
    `export class CreateShelfDto {
       @IsString() name!: string;
       @IsOptional() @IsInt() position?: number;
       @ApiProperty() color?: string;
     }
     export class UpdateShelfDto extends PartialType(OmitType(CreateShelfDto, ['position'] as const)) {}`,
  ),
  source(
    'server/src/modules/shelf/shelf.controller.ts',
    `import { SHELF_ROUTE } from './shelf.constants';
     import { CreateShelfDto, UpdateShelfDto } from './dto/shelf.dto';
     import type { Shelf } from '@bookorbit/types';
     @Controller(SHELF_ROUTE)
     export class ShelfController {
       @Get(':id') one(@Param('id') id: number): Promise<Shelf> {}
       @Post() create(@Body() dto: CreateShelfDto) {}
       @Patch(':id') update(@Body() dto: UpdateShelfDto) {}
       @Post('import') importAll(@Body() dto: CreateShelfDto) {}
       @Sse('events') events() {}
     }`,
  ),
];

const shared = new SharedTypes([source('packages/types/src/shelf.ts', `export interface ShelfInput { name: string; position?: number }`)]);

function check(client: string) {
  const { routes } = extractRoutes(server, stringConsts(server));
  return checkContract(routes, extractCalls([source('client/src/features/shelf/api.ts', client)], shared), new DtoIndex(server));
}

describe('API contract reader', () => {
  it('reads a controller path kept in a const, Sse as GET, and the shared return type', () => {
    const { routes } = extractRoutes(server, stringConsts(server));
    expect(routes.map((route) => `${route.method} /${route.segments.join('/')}`)).toEqual([
      'GET /api/v1/shelves/:id',
      'POST /api/v1/shelves',
      'PATCH /api/v1/shelves/:id',
      'POST /api/v1/shelves/import',
      'GET /api/v1/shelves/events',
    ]);
    expect(routes[0]!.returns).toBe('Shelf');
  });

  it('admits only validated fields, through PartialType and OmitType', () => {
    const dtos = new DtoIndex(server);
    const ref = (name: string) => ({ name, file: 'server/src/modules/shelf/dto/shelf.dto' });
    expect([...dtos.fields(ref('CreateShelfDto'))!].sort()).toEqual(['name', 'position']);
    expect([...dtos.fields(ref('UpdateShelfDto'))!]).toEqual(['name']);
  });

  it('flags a body field the DTO does not admit, written in place or through a shared type', () => {
    const { findings } = check(`
      api('/api/v1/shelves', jsonBody('POST', { name, color }))
      function save(input: ShelfInput) { return api(\`/api/v1/shelves/\${id}\`, { method: 'PATCH', body: JSON.stringify(input) }) }
    `);
    expect(findings.map((finding) => finding.key)).toEqual([
      'unknown-body-field POST /api/v1/shelves client/src/features/shelf/api.ts color',
      'unknown-body-field PATCH /api/v1/shelves/{} client/src/features/shelf/api.ts position',
    ]);
  });

  it('flags a missing route and a wrong method, and lets a filled-in value reach a fixed segment', () => {
    const { findings, matched } = check(`
      api('/api/v1/shelfs')
      api(\`/api/v1/shelves/\${id}\`, { method: 'DELETE' })
      apiJson(\`/api/v1/shelves/\${kind}\`, jsonBody('POST', { name }), 'key')
    `);
    expect(findings.map((finding) => finding.kind)).toEqual(['no-route', 'wrong-method']);
    expect(matched).toBe(1);
  });

  it('reads both sides of a conditional URL, a query string pasted in, and a const of the file', () => {
    const { findings, matched } = check(`
      const BASE = '/api/v1/shelves'
      api(open ? \`\${BASE}/\${id}\` : '/api/v1/shelves/events')
      api(\`\${BASE}/\${id}\${query}\`)
    `);
    expect(findings).toEqual([]);
    expect(matched).toBe(3);
  });

  it('lists what it cannot follow instead of guessing', () => {
    const { unread } = check(`
      api(buildUrl())
      api(\`/api/v1/shelves\${path}\`)
      api('/api/v1/shelves', { method: chosen })
      api('/api/v1/shelves', jsonBody('POST', payload))
    `);
    expect(unread.map((entry) => entry.key.split(' ')[0])).toEqual(['url', 'url', 'method', 'body']);
  });

  it('reads the script of a single-file component', () => {
    expect(vueScript(`<template><p/></template>\n<script setup lang="ts">\napi('/api/v1/shelves')\n</script>`).trim()).toBe(`api('/api/v1/shelves')`);
  });

  it('flags a different shared type for the answer', () => {
    const { findings } = check(`apiJson<ShelfSummary>(\`/api/v1/shelves/\${id}\`, undefined, 'key')`);
    expect(findings.map((finding) => finding.kind)).toEqual(['other-response-type']);
  });
});
