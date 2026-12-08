import { findUnlinkedWorkPairs } from './work-match-pairs';
import type { WorkBookRow } from './work-match.repository';

function book(overrides: Partial<WorkBookRow> & { bookId: number }): WorkBookRow {
  return {
    libraryId: 1,
    title: null,
    subtitle: null,
    authors: [],
    language: null,
    abridged: false,
    isbn10: null,
    isbn13: null,
    providerIds: [],
    formats: [],
    linkGroupId: null,
    ...overrides,
  };
}

const ebook = (overrides: Partial<WorkBookRow> & { bookId: number }) => book({ formats: ['epub'], language: 'en', ...overrides });
const audiobook = (overrides: Partial<WorkBookRow> & { bookId: number }) => book({ formats: ['m4b'], libraryId: 2, language: 'eng', ...overrides });
const dune = { title: 'Dune', authors: ['Frank Herbert'] };

function summary(rows: WorkBookRow[]) {
  return findUnlinkedWorkPairs(rows).map((pair) => [pair.audiobook.bookId, pair.ebook.bookId, pair.confidence, pair.matchedOn]);
}

describe('findUnlinkedWorkPairs', () => {
  it('pairs by ISBN across spellings as certain, beside the same title and author', () => {
    expect(
      summary([
        ebook({ bookId: 1, title: 'Moi qui ai', authors: ['Jacqueline Harpman'], isbn10: '2253150800' }),
        audiobook({ bookId: 2, title: 'Moi qui ai (Unabridged)', authors: ['Jacqueline Harpman'], isbn13: '978-2-253-15080-0' }),
      ]),
    ).toEqual([[2, 1, 'certain', 'isbn']]);
  });

  it('pairs a shared ISBN under another title only as probable, even when both state the same language', () => {
    expect(
      summary([
        ebook({ bookId: 2606, title: 'The Darkening', authors: ['Sunya Mara'], isbn13: '9781529355529', language: 'en' }),
        audiobook({ bookId: 2499, title: 'The Lightstruck', authors: ['Sunya Mara'], isbn13: '9781529355529', language: 'English' }),
        ebook({ bookId: 4457, title: 'The Rule of Names', authors: ['Ursula K. Le Guin'], isbn13: '9780060914349', language: 'en' }),
        audiobook({ bookId: 4515, title: 'The Word of Unbinding', authors: ['Ursula K. Le Guin'], isbn13: '9780060914349', language: 'en' }),
        audiobook({ bookId: 4516, title: 'The Rule of Names', isbn13: '9780060914349', language: 'en' }),
      ]),
    ).toEqual([
      [2499, 2606, 'probable', 'isbn'],
      [4515, 4457, 'probable', 'isbn'],
      [4516, 4457, 'probable', 'isbn'],
    ]);
  });

  it('pairs by a shared edition id as certain, but not the same id under another provider', () => {
    expect(
      summary([
        ebook({ bookId: 1, providerIds: [{ provider: 'goodreads', id: '60811826' }] }),
        audiobook({ bookId: 2, providerIds: [{ provider: 'goodreads', id: '60811826' }] }),
        audiobook({ bookId: 3, providerIds: [{ provider: 'amazon', id: '60811826' }] }),
      ]),
    ).toEqual([[2, 1, 'certain', 'provider']]);
  });

  it('pairs a shared Hardcover or Open Library work id only as probable, since translations share it', () => {
    expect(
      summary([
        ebook({ bookId: 1, providerIds: [{ provider: 'hardcover', id: 'i-who-have' }] }),
        audiobook({ bookId: 2, providerIds: [{ provider: 'hardcover', id: 'i-who-have' }] }),
        ebook({ bookId: 3, providerIds: [{ provider: 'openLibrary', id: 'OL45804W' }] }),
        audiobook({ bookId: 4, providerIds: [{ provider: 'openLibrary', id: 'OL45804W' }] }),
      ]),
    ).toEqual([
      [2, 1, 'probable', 'work'],
      [4, 3, 'probable', 'work'],
    ]);
  });

  it('pairs a shared ISBN only as probable when a language is unknown or the languages differ', () => {
    expect(
      summary([
        ebook({ bookId: 1, isbn13: '9780441013593', language: 'fr' }),
        audiobook({ bookId: 2, isbn13: '9780441013593', language: 'en' }),
        audiobook({ bookId: 3, isbn13: '9780441013593', language: 'und' }),
      ]),
    ).toEqual([
      [2, 1, 'probable', 'isbn'],
      [3, 1, 'probable', 'isbn'],
    ]);
  });

  it('pairs by title and a shared surname as probable', () => {
    expect(
      summary([
        ebook({ bookId: 2588, title: 'I Who Have Never Known Men', authors: ['Jacqueline Harpman'] }),
        audiobook({ bookId: 6618, title: 'I Who Have Never Known Men (Unabridged)', authors: ['TRN Harpman'] }),
      ]),
    ).toEqual([[6618, 2588, 'probable', 'title']]);
  });

  it('never matches a subtitled title against the bare title, nor two different subtitles', () => {
    expect(
      summary([
        ebook({ bookId: 1, title: 'Dune: House Atreides', authors: ['Brian Herbert'] }),
        audiobook({ bookId: 2, title: 'Dune: House Harkonnen', authors: ['Brian Herbert'] }),
        audiobook({ bookId: 3, title: 'Dune', authors: ['Frank Herbert'] }),
        audiobook({ bookId: 4, title: 'Dune', subtitle: 'House Atreides', authors: ['Brian Herbert'] }),
      ]),
    ).toEqual([[4, 1, 'probable', 'title']]);
  });

  it('does not pair a title without a shared surname or without authors', () => {
    expect(
      summary([
        ebook({ bookId: 1, title: 'It', authors: ['Stephen King'] }),
        audiobook({ bookId: 2, title: 'It', authors: ['Wendy Chipman'] }),
        audiobook({ bookId: 3, title: 'It' }),
      ]),
    ).toEqual([]);
  });

  it('leaves out pairs already in one link group and keeps pairs in different groups', () => {
    expect(
      summary([
        ebook({ bookId: 1, ...dune, isbn13: '9781945492624', linkGroupId: 270 }),
        audiobook({ bookId: 2, ...dune, isbn13: '9781945492624', linkGroupId: 270 }),
        audiobook({ bookId: 3, ...dune, isbn13: '9781945492624', linkGroupId: 271 }),
      ]),
    ).toEqual([[3, 1, 'certain', 'isbn']]);
  });

  it('reports a pair once with its strongest reason', () => {
    const pairs = findUnlinkedWorkPairs([
      ebook({ bookId: 1, title: 'Dune', authors: ['Frank Herbert'], isbn13: '9780441013593' }),
      audiobook({ bookId: 2, title: 'Dune', authors: ['Frank Herbert'], isbn13: '9780441013593' }),
    ]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toMatchObject({ confidence: 'certain', matchedOn: 'isbn' });
  });

  it('never pairs a book holding both media with itself, and reports two such books once', () => {
    expect(
      summary([
        book({ bookId: 5, title: 'Dune', authors: ['Frank Herbert'], formats: ['epub', 'm4b'] }),
        book({ bookId: 9, title: 'Dune', authors: ['Frank Herbert'], formats: ['mp3', 'pdf'] }),
      ]),
    ).toEqual([[5, 9, 'probable', 'title']]);
  });

  it('ignores books of one medium on both sides and books without content files', () => {
    expect(
      summary([
        ebook({ bookId: 1, ...dune, isbn13: '9780441013593' }),
        ebook({ bookId: 2, ...dune, isbn13: '9780441013593' }),
        book({ bookId: 3, ...dune, isbn13: '9780441013593' }),
        audiobook({ bookId: 4, ...dune, isbn13: '9780441013593', formats: ['m4b'] }),
        audiobook({ bookId: 5, ...dune, isbn13: '9780441013593', formats: ['mp3'] }),
      ]),
    ).toEqual([
      [4, 1, 'certain', 'isbn'],
      [4, 2, 'certain', 'isbn'],
      [5, 1, 'certain', 'isbn'],
      [5, 2, 'certain', 'isbn'],
    ]);
  });

  it('counts a comic as the ebook side and sorts certain before probable', () => {
    expect(
      summary([
        book({ bookId: 1, title: 'Saga', authors: ['Brian K. Vaughan'], formats: ['cbz'] }),
        audiobook({ bookId: 2, title: 'Saga', authors: ['Brian K. Vaughan'] }),
        ebook({ bookId: 3, providerIds: [{ provider: 'google', id: 'g1' }] }),
        audiobook({ bookId: 4, providerIds: [{ provider: 'google', id: 'g1' }] }),
      ]),
    ).toEqual([
      [4, 3, 'certain', 'provider'],
      [2, 1, 'probable', 'title'],
    ]);
  });
});
