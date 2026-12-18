import { NotFoundException } from '@nestjs/common';

import { csvCell, WordsExportService } from './words-export.service';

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
  return { service: new WordsExportService(words as never), words };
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
