import { readFileSync } from 'fs';
import { resolve } from 'path';

import { CanActivate, ExecutionContext, Injectable, ValidationPipe } from '@nestjs/common';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type { FastifyReply } from 'fastify';

import type { KoreaderCatalogBookListItem } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { KoreaderAnnotationExchangeService } from './koreader-annotation-exchange.service';
import { KoreaderAuthGuard } from './koreader-auth.guard';
import { KoreaderBookmarkExchangeService } from './koreader-bookmark-exchange.service';
import { KoreaderCatalogController } from './koreader-catalog.controller';
import { KoreaderCatalogService } from './koreader-catalog.service';
import { KoreaderPackageService } from './koreader-package.service';
import { KoreaderPluginAnnotationService } from './koreader-plugin-annotation.service';
import { KoreaderPluginController } from './koreader-plugin.controller';
import { KoreaderPluginService } from './koreader-plugin.service';
import { KoreaderStatsService } from './koreader-stats.service';

type Request = { url: string; method?: string; headers?: Record<string, string>; body?: string };
type DeviceManifest = {
  config: { file: string };
  browse: {
    url: string;
    headers: Record<string, string>;
    items: string;
    fields: Record<'title' | 'author' | 'id' | 'url', string>;
    lists: { title: string; url: string }[];
    search: { url: string };
    page_size: number;
  };
  download: { url: string; headers: Record<string, string> };
  events: Record<string, { request: Request }>;
};

const device = JSON.parse(readFileSync(resolve(__dirname, '../../../../xteink-plugin/bookorbit/device.json'), 'utf8')) as DeviceManifest;
const reader = { id: 1, username: 'mira', isSuperuser: false, permissions: [] } as unknown as RequestUser;

const listItem: KoreaderCatalogBookListItem = {
  id: 6498,
  title: 'The September House',
  authors: ['Carissa Orlando', 'Second Author'],
  seriesId: null,
  seriesName: null,
  seriesIndex: null,
  progressPercentage: 51,
  lastReadAt: '2026-11-28T22:17:26.012Z',
  readStatus: 'reading',
  formats: ['epub', 'm4b'],
  hasCover: true,
  thumbnailUrl: '/api/v1/koreader/plugin/catalog/books/6498/thumbnail',
  detailUrl: '/api/v1/koreader/plugin/catalog/books/6498',
  addedAt: '2026-11-20T10:00:00.000Z',
  updatedAt: '2026-11-28T10:47:17.908Z',
  epubFileName: 'The September House - Carissa Orlando (6498).epub',
};

// The firmware's JSON list selectors: dotted paths with numeric array indexes, an empty path for the root.
function resolvePath(value: unknown, path: string): unknown {
  if (!path) return value;
  return path.split('.').reduce<unknown>((node, key) => (node == null ? undefined : (node as Record<string, unknown>)[key]), value);
}

// What CrossInk substitutes into the templates: the config file, the page, the item and the session event.
const SAMPLE_VALUES: Record<string, string> = {
  '{cfg.server}': '',
  '{cfg.user}': 'mira',
  '{cfg.key}': '0123456789abcdef0123456789abcdef',
  '{cfg.device_id}': 'xteink-x3',
  '{page}': '2',
  '{limit}': String(device.browse.page_size),
  '{query}': 'dune%20messiah',
  '{id_enc}': '42',
  '{event.document}': 'fedcba9876543210fedcba9876543210',
  '{event.start_progress_bp}': '1200',
  '{event.end_progress_bp}': '1375',
  '{event.start_time}': '1795974000',
  '{event.end_time}': '1795974420',
  '{event.duration_seconds}': '420',
};

function fill(template: string): string {
  let out = template;
  for (const [token, value] of Object.entries(SAMPLE_VALUES)) out = out.split(token).join(value);
  expect(out, `unfilled template in ${template}`).not.toMatch(/\{[a-z_.]+\}/);
  return out;
}

@Injectable()
class HeaderCheckingGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{ headers: Record<string, string>; user: RequestUser }>();
    if (request.headers['x-auth-user'] !== 'mira' || !request.headers['x-auth-key']) return false;
    request.user = reader;
    return true;
  }
}

const browseUrls = [
  { name: 'default browse', url: device.browse.url },
  ...device.browse.lists.map((list) => ({ name: `list ${list.title}`, url: list.url })),
  { name: 'search', url: device.browse.search.url },
];

describe('xteink-plugin/bookorbit/device.json against the real request validation', () => {
  let app: NestFastifyApplication;
  const catalogService = {
    getBooksPage: vi.fn().mockResolvedValue({ items: [listItem], total: 1, page: 1, size: 8 }),
    streamBookFile: vi.fn((_user: RequestUser, _bookId: number, reply: FastifyReply) => reply.send('epub')),
  };
  const statsService = { uploadPageStats: vi.fn().mockResolvedValue({ accepted: 2, unmatched: [] }) };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [KoreaderCatalogController, KoreaderPluginController],
      providers: [
        { provide: KoreaderCatalogService, useValue: catalogService },
        { provide: KoreaderStatsService, useValue: statsService },
        { provide: KoreaderPluginService, useValue: {} },
        { provide: KoreaderPluginAnnotationService, useValue: {} },
        { provide: KoreaderAnnotationExchangeService, useValue: {} },
        { provide: KoreaderBookmarkExchangeService, useValue: {} },
        { provide: KoreaderPackageService, useValue: {} },
      ],
    })
      .overrideGuard(KoreaderAuthGuard)
      .useClass(HeaderCheckingGuard)
      .compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
    app.setGlobalPrefix('api/v1');
    // The same pipe as main.ts.
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    catalogService.getBooksPage.mockClear();
    catalogService.streamBookFile.mockClear();
    statsService.uploadPageStats.mockClear();
  });

  const browseHeaders = () => Object.fromEntries(Object.entries(device.browse.headers).map(([key, value]) => [key, fill(value)]));

  it.each(browseUrls)('$name passes validation and reaches the books list', async ({ url }) => {
    const response = await app.inject({ method: 'GET', url: fill(url), headers: browseHeaders() });

    expect(response.statusCode, response.body).toBe(200);
    expect(catalogService.getBooksPage).toHaveBeenCalledWith(
      reader,
      expect.objectContaining({ page: 2, size: device.browse.page_size, format: 'epub' }),
    );
  });

  it.each(browseUrls)('$name fails when a stray query parameter is added', async ({ url }) => {
    const response = await app.inject({ method: 'GET', url: `${fill(url)}&stray=1`, headers: browseHeaders() });

    expect(response.statusCode).toBe(400);
    expect(catalogService.getBooksPage).not.toHaveBeenCalled();
  });

  it('reads each row with the manifest selectors the way the firmware list parser does', async () => {
    const response = await app.inject({ method: 'GET', url: fill(device.browse.url), headers: browseHeaders() });
    const rows = resolvePath(response.json(), device.browse.items) as unknown[];

    expect(rows).toHaveLength(1);
    const { fields } = device.browse;
    expect(resolvePath(rows[0], fields.title)).toBe('The September House');
    expect(resolvePath(rows[0], fields.author)).toBe('Carissa Orlando');
    expect(String(resolvePath(rows[0], fields.id))).toBe('6498');
    expect(resolvePath(rows[0], fields.url)).toBe('The September House - Carissa Orlando (6498).epub');
  });

  it('sends Want to read and Finished as the exact-status lists in their home shelf order', async () => {
    for (const [title, readStatus, sort] of [
      ['Want to read', 'want_to_read', 'recently_marked'],
      ['Finished', 'read', 'recently_finished'],
    ]) {
      const list = device.browse.lists.find((candidate) => candidate.title === title)!;
      await app.inject({ method: 'GET', url: fill(list.url), headers: browseHeaders() });
      expect(catalogService.getBooksPage).toHaveBeenLastCalledWith(reader, expect.objectContaining({ readStatus, sort, order: 'desc' }));
    }
  });

  it('downloads the book with the manifest headers through the whole-book route', async () => {
    const headers = Object.fromEntries(Object.entries(device.download.headers).map(([key, value]) => [key, fill(value)]));

    const response = await app.inject({ method: 'GET', url: fill(device.download.url), headers });

    expect(response.statusCode, response.body).toBe(200);
    expect(catalogService.streamBookFile).toHaveBeenCalledWith(reader, 42, expect.anything(), 'epub');

    const stray = await app.inject({ method: 'GET', url: `${fill(device.download.url)}&stray=1`, headers });
    expect(stray.statusCode).toBe(400);
  });

  it('posts a reading session body that page-stats accepts as is', async () => {
    const { request } = device.events['reader.session'];
    const headers = Object.fromEntries(Object.entries(request.headers ?? {}).map(([key, value]) => [key, fill(value)]));

    const response = await app.inject({ method: request.method ?? 'POST', url: fill(request.url), headers, payload: fill(request.body!) });

    expect(response.statusCode, response.body).toBe(201);
    expect(statsService.uploadPageStats).toHaveBeenCalledWith(
      reader,
      expect.objectContaining({
        deviceId: 'xteink-x3',
        books: [
          {
            hash: 'fedcba9876543210fedcba9876543210',
            events: [
              { page: 1200, startTime: 1795974000, durationSeconds: 420, totalPages: 10000 },
              { page: 1375, startTime: 1795974420, durationSeconds: 0, totalPages: 10000 },
            ],
          },
        ],
      }),
    );

    const withStrayField = JSON.stringify({ ...JSON.parse(fill(request.body!)), stray: 1 });
    const rejected = await app.inject({ method: 'POST', url: fill(request.url), headers, payload: withStrayField });
    expect(rejected.statusCode).toBe(400);
  });
});
