import { BadRequestException } from '@nestjs/common';
import { EMPTY_CONTENT_FILTER_RULES, EPUB_COMFORT_DEFAULTS, EPUB_READER_DEFAULTS, type CustomReaderTheme } from '@bookorbit/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { RequestUser } from '../../common/types/request-user';
import { BookService } from '../book/book.service';
import { ReaderPreferencesRepository } from './reader-preferences.repository';
import { ReaderPreferencesService } from './reader-preferences.service';

const user: RequestUser = {
  id: 3,
  username: 'reader',
  name: 'Reader',
  email: null,
  active: true,
  isSuperuser: false,
  isDefaultPassword: false,
  tokenVersion: 1,
  settings: {},
  avatarUrl: null,
  provisioningMethod: 'local',
  permissions: [],
  contentFilters: EMPTY_CONTENT_FILTER_RULES,
};

const repo = {
  findAllDefaults: vi.fn<(...args: [number]) => Promise<Array<{ formatGroup: string; settings: Record<string, unknown> }>>>(),
  upsertDefault: vi.fn<(...args: [number, string, Record<string, unknown>]) => Promise<void>>(),
  patchDefault: vi.fn<(...args: [number, string, Record<string, unknown>, Record<string, unknown>]) => Promise<void>>(),
  patchPreference: vi.fn<(...args: [number, number, Record<string, unknown>, string[]]) => Promise<void>>(),
};
const books = { verifyFileAccess: vi.fn<(...args: [number, RequestUser]) => Promise<{ format: string | null }>>() };

const calm: CustomReaderTheme = { id: 'calm-1', name: 'Calm', bg: '#f4efe4', fg: '#2b2620', link: '#1f5f8b', highlight: '#ffd54f' };

describe('ReaderPreferencesService comfort and read-along keys', () => {
  let service: ReaderPreferencesService;

  beforeEach(() => {
    vi.clearAllMocks();
    repo.upsertDefault.mockResolvedValue(undefined);
    repo.findAllDefaults.mockResolvedValue([]);
    repo.patchDefault.mockResolvedValue(undefined);
    repo.patchPreference.mockResolvedValue(undefined);
    books.verifyFileAccess.mockResolvedValue({ format: 'epub' });
    service = new ReaderPreferencesService(repo as unknown as ReaderPreferencesRepository, books as unknown as BookService);
  });

  it('stores every comfort default as given, so a full epub object round-trips unchanged', async () => {
    await service.upsertDefault(user.id, 'epub', { ...EPUB_READER_DEFAULTS, customThemes: [calm] });
    expect(repo.upsertDefault).toHaveBeenCalledWith(3, 'epub', { ...EPUB_READER_DEFAULTS, customThemes: [calm] });
  });

  it('keeps stored read-along settings and colour themes when an older client sends a full epub object without them', async () => {
    repo.findAllDefaults.mockResolvedValueOnce([
      { formatGroup: 'pdf', settings: {} },
      { formatGroup: 'epub', settings: { ...EPUB_READER_DEFAULTS, readAlongRate: 1.5, lineFocus: true, customThemes: [calm] } },
    ]);
    const legacy: Record<string, unknown> = { ...EPUB_READER_DEFAULTS, fontSize: 22 };
    for (const key of Object.keys(EPUB_COMFORT_DEFAULTS)) delete legacy[key];
    await service.upsertDefault(user.id, 'epub', legacy);
    expect(repo.upsertDefault.mock.calls[0]?.[2]).toMatchObject({
      fontSize: 22,
      readAlongRate: 1.5,
      lineFocus: true,
      customThemes: [calm],
      bionicReading: false,
    });
  });

  it('keeps a stored highlight unit when an older client saves a full epub object without it', async () => {
    repo.findAllDefaults.mockResolvedValueOnce([{ formatGroup: 'epub', settings: { ...EPUB_READER_DEFAULTS, readAlongHighlightUnit: 'word' } }]);
    const older: Record<string, unknown> = { ...EPUB_READER_DEFAULTS, fontSize: 21 };
    delete older.readAlongHighlightUnit;
    await service.upsertDefault(user.id, 'epub', older);
    expect(repo.upsertDefault.mock.calls[0]?.[2]).toMatchObject({ fontSize: 21, readAlongHighlightUnit: 'word' });
  });

  it('lets a full PUT that carries the comfort keys replace them', async () => {
    await service.upsertDefault(user.id, 'epub', { ...EPUB_READER_DEFAULTS, readAlongRate: 2 });
    expect(repo.findAllDefaults).not.toHaveBeenCalled();
    expect(repo.upsertDefault.mock.calls[0]?.[2]).toMatchObject({ readAlongRate: 2, customThemes: [] });
  });

  it('does not fold comfort defaults into a row on a one-key patch', async () => {
    await service.patchDefault(user.id, 'epub', { themeName: 'sepia' });
    const builtin = repo.patchDefault.mock.calls[0]?.[2] ?? {};
    for (const key of Object.keys(EPUB_COMFORT_DEFAULTS)) expect(builtin).not.toHaveProperty(key);
    expect(builtin).toHaveProperty('fontSize', EPUB_READER_DEFAULTS.fontSize);
  });

  it.each(['BoComfortLexend, sans-serif', '__userfont_my_font', "'Atkinson Hyperlegible', serif", 'serif'])(
    'accepts the font family %s',
    async (fontFamily) => {
      await service.patchDefault(user.id, 'epub', { fontFamily });
      expect(repo.patchDefault.mock.calls[0]?.[3]).toEqual({ fontFamily });
    },
  );

  it.each(['serif; } body { display: none', 'x</style>', 'url(evil)', 'a'.repeat(201), ''])('refuses the font family %s', async (fontFamily) => {
    await expect(service.patchDefault(user.id, 'epub', { fontFamily })).rejects.toThrow(BadRequestException);
  });

  it('still accepts a full epub object from a client that predates the comfort keys', async () => {
    const legacy: Record<string, unknown> = { ...EPUB_READER_DEFAULTS };
    for (const key of Object.keys(EPUB_COMFORT_DEFAULTS)) delete legacy[key];
    await service.upsertDefault(user.id, 'epub', legacy);
    expect(repo.upsertDefault.mock.calls[0]?.[2]).not.toHaveProperty('readAlongRate');
  });

  it('patches only the read-along keys that were sent', async () => {
    await service.patchDefault(user.id, 'epub', { readAlongRate: 1.5, readAlongLyrics: true, readAlongHighlightColor: '#22aa88' });
    expect(repo.patchDefault.mock.calls[0]?.[3]).toEqual({ readAlongRate: 1.5, readAlongLyrics: true, readAlongHighlightColor: '#22aa88' });
  });

  it.each(['sentence-word', 'sentence', 'word'])('accepts the highlight unit %s', async (readAlongHighlightUnit) => {
    await service.patchDefault(user.id, 'epub', { readAlongHighlightUnit });
    expect(repo.patchDefault.mock.calls[0]?.[3]).toEqual({ readAlongHighlightUnit });
  });

  it('accepts the new 72 px maximum and refuses anything above it', async () => {
    await service.patchPreference(user, 5, { fontSize: 72 }, undefined);
    expect(repo.patchPreference).toHaveBeenCalledWith(3, 5, { fontSize: 72 }, []);
    await expect(service.patchPreference(user, 5, { fontSize: 73 }, undefined)).rejects.toThrow(BadRequestException);
  });

  it('lets a book unset a comfort key so it falls back to the account', async () => {
    await service.patchPreference(user, 5, undefined, ['readingRuler', 'maxLineChars']);
    expect(repo.patchPreference).toHaveBeenCalledWith(3, 5, {}, ['readingRuler', 'maxLineChars']);
  });

  it.each([
    ['a colour that is not hex', { readAlongHighlightColor: 'red; background:url(x)' }],
    ['a custom theme colour that could break out of the stylesheet', { customThemes: [{ ...calm, bg: '#fff}body{' }] }],
    ['an unknown highlight style', { readAlongHighlightStyle: 'blink' }],
    ['an unknown highlight unit', { readAlongHighlightUnit: 'paragraph' }],
    ['a speed past 4x', { readAlongRate: 5 }],
    ['a line length below the minimum', { maxLineChars: 10 }],
    ['an empty custom theme name', { customThemes: [{ ...calm, name: '  ' }] }],
    ['two custom themes with one id', { customThemes: [calm, { ...calm, name: 'Copy' }] }],
    ['thirteen custom themes', { customThemes: Array.from({ length: 13 }, (_, i) => ({ ...calm, id: `t-${i}` })) }],
    ['an unknown key on a custom theme', { customThemes: [{ ...calm, css: 'x' }] }],
  ])('refuses %s', async (_label, set) => {
    await expect(service.patchDefault(user.id, 'epub', set)).rejects.toThrow(BadRequestException);
    expect(repo.patchDefault).not.toHaveBeenCalled();
  });
});
