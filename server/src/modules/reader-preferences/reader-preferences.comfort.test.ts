import { BadRequestException } from '@nestjs/common';
import { EMPTY_CONTENT_FILTER_RULES, EPUB_COMFORT_DEFAULTS, EPUB_READER_DEFAULTS, type CustomReaderTheme } from '@bookorbit/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { RequestUser } from '../../common/types/request-user';
import { fakeReaderPreferencesRepository } from '../../../test/helpers/reader-preferences-repository.fake';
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

const books = { verifyFileAccess: vi.fn<(...args: [number, RequestUser]) => Promise<{ format: string | null }>>() };

const AT = { now: 1_800_000_000_000 };

const EPUB_BUILTIN_WITHOUT_COMFORT = Object.fromEntries(
  Object.entries(EPUB_READER_DEFAULTS).filter(([key]) => !Object.hasOwn(EPUB_COMFORT_DEFAULTS, key)),
);

const calm: CustomReaderTheme = { id: 'calm-1', name: 'Calm', bg: '#f4efe4', fg: '#2b2620', link: '#1f5f8b', highlight: '#ffd54f' };

describe('ReaderPreferencesService comfort and read-along keys', () => {
  let service: ReaderPreferencesService;
  let fake: ReturnType<typeof fakeReaderPreferencesRepository>;

  beforeEach(() => {
    vi.clearAllMocks();
    books.verifyFileAccess.mockResolvedValue({ format: 'epub' });
    fake = fakeReaderPreferencesRepository(() => AT.now - 60_000);
    service = new ReaderPreferencesService(fake.repo as unknown as ReaderPreferencesRepository, books as unknown as BookService);
  });

  function expectDefaultPatched(set: Record<string, unknown>) {
    expect(fake.defaultSettings(3, 'epub')).toEqual({ ...EPUB_BUILTIN_WITHOUT_COMFORT, ...set });
    expect(Object.keys(fake.defaultClock(3, 'epub').keyTimes).sort()).toEqual(Object.keys(set).sort());
  }

  it('stores every comfort default as given, so a full epub object round-trips unchanged', async () => {
    await service.upsertDefault(user.id, 'epub', { ...EPUB_READER_DEFAULTS, customThemes: [calm] }, AT);
    expect(fake.defaultSettings(3, 'epub')).toEqual({ ...EPUB_READER_DEFAULTS, customThemes: [calm] });
  });

  it('keeps stored read-along settings and colour themes when an older client sends a full epub object without them', async () => {
    fake.seedDefault(3, 'pdf', {});
    fake.seedDefault(3, 'epub', { ...EPUB_READER_DEFAULTS, readAlongRate: 1.5, lineFocus: true, customThemes: [calm] });
    const legacy: Record<string, unknown> = { ...EPUB_READER_DEFAULTS, fontSize: 22 };
    for (const key of Object.keys(EPUB_COMFORT_DEFAULTS)) delete legacy[key];
    await service.upsertDefault(user.id, 'epub', legacy, AT);
    expect(fake.defaultSettings(3, 'epub')).toMatchObject({
      fontSize: 22,
      readAlongRate: 1.5,
      lineFocus: true,
      customThemes: [calm],
      bionicReading: false,
    });
    expect(fake.defaultSettings(3, 'epub')).toEqual({
      ...EPUB_READER_DEFAULTS,
      fontSize: 22,
      readAlongRate: 1.5,
      lineFocus: true,
      customThemes: [calm],
    });
  });

  it('keeps a stored highlight unit when an older client saves a full epub object without it', async () => {
    fake.seedDefault(3, 'epub', { ...EPUB_READER_DEFAULTS, readAlongHighlightUnit: 'word' });
    const older: Record<string, unknown> = { ...EPUB_READER_DEFAULTS, fontSize: 21 };
    delete older.readAlongHighlightUnit;
    await service.upsertDefault(user.id, 'epub', older, AT);
    expect(fake.defaultSettings(3, 'epub')).toMatchObject({ fontSize: 21, readAlongHighlightUnit: 'word' });
    expect(fake.defaultSettings(3, 'epub')).toEqual({ ...EPUB_READER_DEFAULTS, fontSize: 21, readAlongHighlightUnit: 'word' });
  });

  it("keeps a book's own comfort keys when an older client saves that book in full without them", async () => {
    fake.seedPreference(3, 5, { fontSize: 20, readingRuler: true, maxLineChars: 60 });
    await service.upsertPreference(user, 5, { fontSize: 22, lineHeight: 1.6 }, AT);
    expect(fake.preference(3, 5)).toEqual({ fontSize: 22, lineHeight: 1.6, readingRuler: true, maxLineChars: 60 });
  });

  it('lets a full PUT that carries the comfort keys replace them', async () => {
    fake.seedDefault(3, 'epub', { ...EPUB_READER_DEFAULTS, readAlongRate: 1.5, customThemes: [calm] });
    await service.upsertDefault(user.id, 'epub', { ...EPUB_READER_DEFAULTS, readAlongRate: 2 }, AT);
    expect(fake.defaultSettings(3, 'epub')).toMatchObject({ readAlongRate: 2, customThemes: [] });
    expect(fake.defaultSettings(3, 'epub')).toEqual({ ...EPUB_READER_DEFAULTS, readAlongRate: 2 });
  });

  it('does not fold comfort defaults into a row on a one-key patch', async () => {
    await service.patchDefault(user.id, 'epub', { set: { themeName: 'sepia' } }, AT);
    const kept = fake.defaultSettings(3, 'epub') ?? {};
    for (const key of Object.keys(EPUB_COMFORT_DEFAULTS)) expect(kept).not.toHaveProperty(key);
    expect(kept).toHaveProperty('fontSize', EPUB_READER_DEFAULTS.fontSize);
  });

  it.each(['BoComfortLexend, sans-serif', '__userfont_my_font', "'Atkinson Hyperlegible', serif", 'serif'])(
    'accepts the font family %s',
    async (fontFamily) => {
      await service.patchDefault(user.id, 'epub', { set: { fontFamily } }, AT);
      expectDefaultPatched({ fontFamily });
    },
  );

  it.each(['serif; } body { display: none', 'x</style>', 'url(evil)', 'a'.repeat(201), ''])('refuses the font family %s', async (fontFamily) => {
    await expect(service.patchDefault(user.id, 'epub', { set: { fontFamily } }, AT)).rejects.toThrow(/Invalid epub reader settings at "fontFamily"/);
    expect(fake.repo.saveDefaultInOrder).not.toHaveBeenCalled();
  });

  it('still accepts a full epub object from a client that predates the comfort keys', async () => {
    const legacy: Record<string, unknown> = { ...EPUB_READER_DEFAULTS };
    for (const key of Object.keys(EPUB_COMFORT_DEFAULTS)) delete legacy[key];
    await service.upsertDefault(user.id, 'epub', legacy, AT);
    expect(fake.defaultSettings(3, 'epub')).not.toHaveProperty('readAlongRate');
    expect(fake.defaultSettings(3, 'epub')).toEqual(legacy);
  });

  it('patches only the read-along keys that were sent', async () => {
    await service.patchDefault(user.id, 'epub', { set: { readAlongRate: 1.5, readAlongLyrics: true, readAlongHighlightColor: '#22aa88' } }, AT);
    expectDefaultPatched({ readAlongRate: 1.5, readAlongLyrics: true, readAlongHighlightColor: '#22aa88' });
  });

  it.each(['sentence-word', 'sentence', 'word'])('accepts the highlight unit %s', async (readAlongHighlightUnit) => {
    await service.patchDefault(user.id, 'epub', { set: { readAlongHighlightUnit } }, AT);
    expectDefaultPatched({ readAlongHighlightUnit });
  });

  it('accepts the new 72 px maximum and refuses anything above it', async () => {
    await service.patchPreference(user, 5, { set: { fontSize: 72 } }, AT);
    expect(fake.preference(3, 5)).toEqual({ fontSize: 72 });
    await expect(service.patchPreference(user, 5, { set: { fontSize: 73 } }, AT)).rejects.toThrow(/Invalid epub reader settings at "fontSize"/);
  });

  it('lets a book unset a comfort key so it falls back to the account', async () => {
    fake.seedPreference(3, 5, { readingRuler: true, maxLineChars: 60, fontSize: 20 });
    await service.patchPreference(user, 5, { unset: ['readingRuler', 'maxLineChars'] }, AT);
    expect(fake.preference(3, 5)).toEqual({ fontSize: 20 });
    expect(fake.preferenceClock(3, 5).keyTimes).toEqual(expect.objectContaining({ readingRuler: AT.now, maxLineChars: AT.now }));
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
    const saving = service.patchDefault(user.id, 'epub', { set }, AT);
    await expect(saving).rejects.toBeInstanceOf(BadRequestException);
    await expect(saving).rejects.toThrow(/Invalid epub reader settings/);
    expect(fake.repo.saveDefaultInOrder).not.toHaveBeenCalled();
  });
});

describe('ReaderPreferencesService comfort preset records', () => {
  let service: ReaderPreferencesService;
  let fake: ReturnType<typeof fakeReaderPreferencesRepository>;

  const dyslexia = {
    order: 1,
    keys: {
      fontFamily: { before: null, set: 'OpenDyslexic, sans-serif' },
      lineHeight: { before: 1.5, set: 1.8 },
      plainAlignment: { before: false, set: true },
      maxLineChars: { before: null, set: 65 },
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    books.verifyFileAccess.mockResolvedValue({ format: 'epub' });
    fake = fakeReaderPreferencesRepository(() => AT.now - 60_000);
    service = new ReaderPreferencesService(fake.repo as unknown as ReaderPreferencesRepository, books as unknown as BookService);
  });

  it('saves a record with the values it describes in one account patch', async () => {
    const set = { comfortPresetDyslexia: dyslexia, fontFamily: 'OpenDyslexic, sans-serif', lineHeight: 1.8, plainAlignment: true, maxLineChars: 65 };
    await service.patchDefault(user.id, 'epub', { set }, AT);
    expect(fake.defaultSettings(3, 'epub')).toMatchObject(set);
  });

  it('removes a record by saving null, and keeps both records when an older client sends a full object without them', async () => {
    await service.patchDefault(
      user.id,
      'epub',
      { set: { comfortPresetDyslexia: dyslexia, comfortPresetAdhd: { order: 2, keys: { lineFocus: { before: false, set: true } } } } },
      AT,
    );
    await service.patchDefault(user.id, 'epub', { set: { comfortPresetAdhd: null } }, { now: AT.now + 1 });
    expect(fake.defaultSettings(3, 'epub')).toMatchObject({ comfortPresetDyslexia: dyslexia, comfortPresetAdhd: null });

    const legacy: Record<string, unknown> = { ...EPUB_READER_DEFAULTS, fontSize: 22 };
    for (const key of Object.keys(EPUB_COMFORT_DEFAULTS)) delete legacy[key];
    await service.upsertDefault(user.id, 'epub', legacy, { now: AT.now + 2 });
    expect(fake.defaultSettings(3, 'epub')).toMatchObject({ fontSize: 22, comfortPresetDyslexia: dyslexia });
  });

  it('refuses a record on a book, in a patch, an unset or a full save', async () => {
    await expect(service.patchPreference(user, 5, { set: { comfortPresetDyslexia: dyslexia } }, AT)).rejects.toThrow(/account/);
    await expect(service.patchPreference(user, 5, { unset: ['comfortPresetAdhd'] }, AT)).rejects.toThrow(/account/);
    await expect(service.upsertPreference(user, 5, { fontSize: 20, comfortPresetAdhd: null }, AT)).rejects.toThrow(/account/);
    expect(fake.repo.savePreferenceInOrder).not.toHaveBeenCalled();
  });

  it.each([
    ['a key no preset sets', { ...dyslexia, keys: { themeName: { before: 'default', set: 'sepia' } } }],
    ["a value that breaks the key's own rule", { ...dyslexia, keys: { fontFamily: { before: null, set: 'x;}body{' } } }],
    ['a missing previous value', { ...dyslexia, keys: { lineHeight: { set: 1.8 } } }],
    ['an extra field', { ...dyslexia, note: 'x' }],
    ['an order below one', { ...dyslexia, order: 0 }],
    ['an order that is not whole', { ...dyslexia, order: 1.5 }],
  ])('refuses a record with %s', async (_label, record) => {
    const saving = service.patchDefault(user.id, 'epub', { set: { comfortPresetDyslexia: record } }, AT);
    await expect(saving).rejects.toBeInstanceOf(BadRequestException);
    expect(fake.repo.saveDefaultInOrder).not.toHaveBeenCalled();
  });
});
