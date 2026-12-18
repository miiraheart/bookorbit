import { NotFoundException } from '@nestjs/common';

import type { ApkgModel, ApkgNote } from './anki-apkg';
import { csvCell, markedSentence, WordsExportService } from './words-export.service';

const writeApkg = vi.hoisted(() =>
  vi.fn<
    (input: { deck: { id: number; name: string }; model: ApkgModel; notes: ApkgNote[]; media: { name: string; bytes: Buffer }[] }) => Promise<Buffer>
  >(() => Promise.resolve(Buffer.from('PK'))),
);
vi.mock('./anki-apkg', () => ({ writeApkg }));

const reader = { id: 3 } as never;

function word(id: number, lemma: string) {
  return {
    id,
    language: 'fr' as const,
    lemma,
    pos: 'v',
    status: 'learning' as const,
    translations: ['to whisper', 'murmur'],
    notes: null,
    definition: '=SUM(A1)',
    occurrences: [
      {
        id: 1,
        wordId: id,
        bookId: 9,
        bookTitle: 'Le Livre',
        bookFileId: 2,
        surface: 'chuchotait',
        sentence: 'Elle "chuchotait".',
        cfi: null,
        chapterTitle: 'Un',
        sessionId: null,
        annotationId: null,
        hasAudio: false,
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    ],
    occurrenceCount: 1,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
  };
}

function setup(total = 2) {
  const all = Array.from({ length: total }, (_, index) => word(index + 1, `mot${index + 1}`));
  const words = {
    list: vi.fn((_user: unknown, query: { page: number; pageSize: number }) =>
      Promise.resolve({
        items: all.slice((query.page - 1) * query.pageSize, query.page * query.pageSize),
        total,
        page: query.page,
        pageSize: query.pageSize,
      }),
    ),
  };
  const cache = {
    takeMany: vi.fn(() => Promise.resolve(new Map([['k', { examples: [{ source: 'Il <em>chuchotait</em>', target: 'He <em>whispered</em>' }] }]]))),
  };
  const lookups = { cachedConjugations: vi.fn(() => Promise.resolve(new Map())) };
  const audio = { occurrenceClip: vi.fn(() => Promise.resolve(Buffer.from('mp3'))) };
  return { service: new WordsExportService(words as never, cache as never, lookups as never, audio as never), words, cache, lookups, audio };
}

describe('CSV export', () => {
  it('quotes every cell and keeps what a spreadsheet would run as a formula as text', () => {
    expect(csvCell('a "b"')).toBe('"a ""b"""');
    expect(csvCell('=SUM(A1)')).toBe(`"'=SUM(A1)"`);
    expect(csvCell('line\nbreak')).toBe('"line break"');
    expect(csvCell(null)).toBe('""');
    expect(csvCell('\r=HYPERLINK("x")')).toBe(`" '=HYPERLINK(""x"")"`.replace(' ', ''));
  });

  it('writes one row per word with its first place, readable by Excel (BOM, CRLF)', async () => {
    const { service } = setup();
    const csv = await service.csv(reader, { scope: 'all' });
    const lines = csv.slice(1).trimEnd().split('\r\n');
    expect(csv.startsWith('﻿')).toBe(true);
    expect(lines[0]).toBe('lemma,word,translations,status,pos,sentence,book,chapter,notes,definition,saved');
    expect(lines[1]).toBe(
      `"mot1","chuchotait","to whisper, murmur","learning","v","Elle ""chuchotait"".","Le Livre","Un","","'=SUM(A1)","2026-12-01"`,
    );
    expect(lines).toHaveLength(3);
  });

  it('reads the words a page at a time, filtered to the book or lesson asked for', async () => {
    const { service, words } = setup(450);
    expect((await service.csv(reader, { scope: 'book', id: 9 })).trimEnd().split('\r\n')).toHaveLength(451);
    expect(words.list).toHaveBeenCalledWith(reader, expect.objectContaining({ bookId: 9, page: 1 }));
    expect(words.list).toHaveBeenCalledTimes(3);
    await service.csv(reader, { scope: 'session', id: 4 });
    expect(words.list).toHaveBeenLastCalledWith(reader, expect.objectContaining({ sessionId: 4 }));
  });

  it('refuses a book or lesson export without saying which', async () => {
    await expect(setup().service.csv(reader, { scope: 'book' })).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('Anki package export', () => {
  it('builds one note per word in the frozen BookOrbit Word type, under the deck name asked for', async () => {
    const { service, lookups } = setup(3);
    expect((await service.apkg(reader, { scope: 'all' }, 'Mes mots')).toString()).toBe('PK');
    const input = writeApkg.mock.calls.at(-1)![0];
    expect(input.deck).toEqual({ id: 1797011000002, name: 'Mes mots' });
    expect(input.model.name).toBe('BookOrbit Word');
    expect(input.notes.map((n) => n.guid)).toEqual(['bookorbit-word-1', 'bookorbit-word-2', 'bookorbit-word-3']);
    expect(input.notes[0]!.fields).toHaveLength(input.model.fields.length);
    expect(input.notes[0]!.tags).toEqual(['bookorbit', 'learning']);
    expect(lookups.cachedConjugations).toHaveBeenCalledTimes(1);
  });

  it('adds the narrated sentence of words that have one, and none for the others', async () => {
    const { service, words } = setup(2);
    const listed = await words.list(reader, { page: 1, pageSize: 200 });
    listed.items[0]!.occurrences[0]!.hasAudio = true;
    words.list.mockResolvedValueOnce(listed as never);
    await service.apkg(reader, { scope: 'all' }, 'D');
    const input = writeApkg.mock.calls.at(-1)![0];
    expect(input.media.map((m) => m.name)).toEqual(['bookorbit-word-1.mp3']);
    expect(input.notes[0]!.fields.at(-1)).toBe('[sound:bookorbit-word-1.mp3]');
    expect(input.notes[1]!.fields.at(-1)).toBe('');
  });

  it('marks the word in its sentence and escapes everything else', () => {
    expect(markedSentence('Elle <b>chuchotait</b>.', 'chuchotait')).toBe('Elle &lt;b&gt;<b>chuchotait</b>&lt;/b&gt;.');
  });
});

describe('packages for AnkiConnect on the Mac', () => {
  it('builds a book page by page and says which page comes next', async () => {
    const { service, words } = setupAnki();
    const full = Array.from({ length: 200 }, (_, i) => word(i + 1, `mot${i}`));
    words.list.mockResolvedValueOnce({ items: full, total: 201, page: 1, pageSize: 200 });
    const first = await service.ankiPackage(reader, { scope: 'book', id: 9, page: 1 }, 'Mes mots');
    expect(words.list).toHaveBeenCalledWith(reader, { bookId: 9, page: 1, pageSize: 200 });
    expect(first).toMatchObject({ notes: 200, nextPage: 2 });
    expect(first.bytes.subarray(0, 2).toString()).toBe('PK');
    words.list.mockResolvedValueOnce({ items: [word(201, 'dernier')], total: 201, page: 2, pageSize: 200 });
    expect(await service.ankiPackage(reader, { scope: 'book', id: 9, page: 2 }, 'Mes mots')).toMatchObject({ notes: 1, nextPage: null });
  });

  it('packs the words just saved, with their clip, and leaves out a word deleted meanwhile', async () => {
    const { service, words, audio } = setupAnki();
    words.get.mockImplementation((_u: unknown, id: number) =>
      id === 3 ? Promise.reject(new NotFoundException('gone')) : Promise.resolve(id === 1 ? withClip : word(2, 'maison')),
    );
    audio.occurrenceClip.mockResolvedValue(Buffer.from('mp3'));
    const built = await service.ankiPackage(reader, { ids: [1, 3, 2, 1] }, 'Mes mots');
    expect(words.get).toHaveBeenCalledTimes(3);
    expect(built).toMatchObject({ notes: 2, clips: 1, nextPage: null });
  });

  it("refuses when none of the words is the reader's", async () => {
    const { service, words } = setupAnki();
    words.get.mockRejectedValue(new NotFoundException('gone'));
    await expect(service.ankiPackage(reader, { ids: [7] }, 'Mes mots')).rejects.toBeInstanceOf(NotFoundException);
  });
});

const withClip = { ...word(1, 'chuchoter'), occurrences: [{ ...word(1, 'chuchoter').occurrences[0]!, id: 10, hasAudio: true }] };

function setupAnki() {
  const words = { list: vi.fn(), get: vi.fn() };
  const cache = { takeMany: vi.fn(() => Promise.resolve(new Map())) };
  const lookups = { cachedConjugations: vi.fn(() => Promise.resolve(new Map())) };
  const audio = { occurrenceClip: vi.fn() };
  return { service: new WordsExportService(words as never, cache as never, lookups as never, audio as never), words, audio };
}
