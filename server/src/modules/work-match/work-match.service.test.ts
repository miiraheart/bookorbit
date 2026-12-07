import { workKeys, workProbe } from './work-match-keys';
import type { WorkBookRow, WorkMatchRepository, WorkVisibility } from './work-match.repository';
import { WorkMatchService, workVisibilityFor } from './work-match.service';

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

function visible(row: WorkBookRow, visibility: WorkVisibility): boolean {
  return visibility === null || visibility.libraryIds === null || visibility.libraryIds.includes(row.libraryId);
}

/** Answers the way the SQL does: by the probe's keys, within what the viewer can see. */
function makeService(shelf: WorkBookRow[]) {
  const repo = {
    findBooks: vi.fn((ids: number[], visibility: WorkVisibility) =>
      Promise.resolve(shelf.filter((row) => ids.includes(row.bookId) && visible(row, visibility))),
    ),
    findLinkMembers: vi.fn((groupIds: number[], visibility: WorkVisibility) =>
      Promise.resolve(shelf.filter((row) => row.linkGroupId !== null && groupIds.includes(row.linkGroupId) && visible(row, visibility))),
    ),
    findCandidates: vi.fn((probe: ReturnType<typeof workProbe>, visibility: WorkVisibility) =>
      Promise.resolve(
        shelf.filter((row) => {
          if (!visible(row, visibility)) return false;
          const keys = workKeys({ isbns: [row.isbn13, row.isbn10], providerIds: row.providerIds, title: row.title, authors: row.authors });
          return (
            [...keys.isbn13s].some((isbn) => probe.isbn13s.includes(isbn)) ||
            [...probe.providerIds.values()].flat().some((id) => row.providerIds.some((entry) => entry.id === id)) ||
            [...keys.surnames].some((surname) => probe.surnames.includes(surname))
          );
        }),
      ),
    ),
  };
  return { service: new WorkMatchService(repo as unknown as WorkMatchRepository), repo };
}

const harpmanEbook = book({
  bookId: 2588,
  libraryId: 16,
  title: 'I Who Have Never Known Men',
  authors: ['Jacqueline Harpman'],
  isbn13: '9781473570801',
  providerIds: [{ provider: 'goodreads', id: '60811826' }],
  formats: ['epub', 'kepub', 'pdf'],
  language: 'en',
});
const harpmanAudiobook = book({
  bookId: 6618,
  libraryId: 14,
  title: 'I Who Have Never Known Men',
  authors: ['TRN Harpman'],
  isbn13: '9781945492624',
  providerIds: [{ provider: 'hardcover', id: 'i-who-have-never-known-men' }],
  formats: ['m4b'],
  language: 'en',
});

describe('WorkMatchService.findSameWorkBooks', () => {
  it('finds a book by ISBN as certain', async () => {
    const { service } = makeService([harpmanEbook]);
    const matches = await service.findSameWorkBooks(
      { identity: { isbns: ['978-1-4735-7080-1'], title: 'Other title', language: 'English' }, medium: 'ebook' },
      null,
    );
    expect(matches).toEqual([{ bookId: 2588, libraryId: 16, confidence: 'certain', matchedOn: 'isbn', viaBookId: null, media: ['ebook'] }]);
  });

  it('finds a book by ISBN only as probable when the language is unknown on either side or differs', async () => {
    const unknownShelf = book({ ...harpmanEbook, bookId: 2589, isbn13: '9780000000002', language: 'und' });
    const { service } = makeService([harpmanEbook, unknownShelf]);
    const ask = (isbn: string, language?: string) => service.findSameWorkBooks({ identity: { isbns: [isbn], language }, medium: 'ebook' }, null);
    expect(await ask('9781473570801')).toEqual([expect.objectContaining({ bookId: 2588, confidence: 'probable', matchedOn: 'isbn' })]);
    expect(await ask('9781473570801', 'fr')).toEqual([expect.objectContaining({ bookId: 2588, confidence: 'probable', matchedOn: 'isbn' })]);
    expect(await ask('9780000000002', 'en')).toEqual([expect.objectContaining({ bookId: 2589, confidence: 'probable', matchedOn: 'isbn' })]);
  });

  it('finds a book by ISBN only as probable when one edition is abridged and the other is not', async () => {
    const abridged = book({ ...harpmanEbook, title: 'Dune (Abridged)', isbn13: '9780441013593' });
    const { service } = makeService([abridged]);
    const [match] = await service.findSameWorkBooks({ identity: { isbns: ['9780441013593'], title: 'Dune', language: 'en' } }, null);
    expect(match).toMatchObject({ bookId: 2588, confidence: 'probable', matchedOn: 'isbn' });
  });

  it('finds a book by a shared Hardcover work id only as probable', async () => {
    const { service } = makeService([harpmanAudiobook]);
    const [match] = await service.findSameWorkBooks(
      { identity: { providerIds: [{ provider: 'hardcover', id: 'i-who-have-never-known-men' }], language: 'en' } },
      null,
    );
    expect(match).toMatchObject({ bookId: 6618, confidence: 'probable', matchedOn: 'work' });
  });

  it('finds a book by provider id as certain', async () => {
    const { service } = makeService([harpmanEbook]);
    const [match] = await service.findSameWorkBooks({ identity: { providerIds: [{ provider: 'goodreads', id: '60811826' }], language: 'en' } }, null);
    expect(match).toMatchObject({ bookId: 2588, confidence: 'certain', matchedOn: 'provider' });
  });

  it('finds a book by title and author surname as probable, accents and case aside', async () => {
    const zola = book({ bookId: 7, title: 'Germinal', authors: ['Zola, Émile'], formats: ['epub'] });
    const { service } = makeService([zola]);
    const [match] = await service.findSameWorkBooks({ identity: { title: 'GERMINAL', authors: ['Emile Zola'] }, medium: 'ebook' }, null);
    expect(match).toMatchObject({ bookId: 7, confidence: 'probable', matchedOn: 'title' });
  });

  it('finds the Harpman ebook from the audiobook record with the wrong author and ISBN', async () => {
    const { service } = makeService([harpmanEbook, harpmanAudiobook]);
    const matches = await service.findSameWorkBooks({ identity: {}, fromBookIds: [6618], medium: 'ebook' }, null);
    expect(matches).toEqual([expect.objectContaining({ bookId: 2588, confidence: 'probable', matchedOn: 'title' })]);
  });

  it('respects the medium: an ebook does not answer an audiobook request', async () => {
    const { service } = makeService([harpmanEbook]);
    expect(await service.findSameWorkBooks({ identity: { isbns: ['9781473570801'] }, medium: 'audiobook' }, null)).toEqual([]);
  });

  it('counts a comic file as the readable medium', async () => {
    const comic = book({ bookId: 8, isbn13: '9780306406157', formats: ['cbz'] });
    const { service } = makeService([comic]);
    const [match] = await service.findSameWorkBooks({ identity: { isbns: ['9780306406157'] }, medium: 'ebook' }, null);
    expect(match).toMatchObject({ bookId: 8, media: ['ebook'] });
  });

  it('returns books of any medium when none is asked for', async () => {
    const { service } = makeService([harpmanEbook, harpmanAudiobook]);
    const matches = await service.findSameWorkBooks({ identity: { title: 'I Who Have Never Known Men', authors: ['Jacqueline Harpman'] } }, null);
    expect(matches.map((match) => [match.bookId, match.media])).toEqual([
      [2588, ['ebook']],
      [6618, ['audiobook']],
    ]);
  });

  it('counts a book linked to the source book as certain, in the right medium', async () => {
    const page = book({ bookId: 1, title: 'Unrelated title', formats: ['epub'], linkGroupId: 5, language: 'en' });
    const linked = book({ bookId: 2, title: 'Different title', formats: ['mp3'], linkGroupId: 5, language: 'en' });
    const { service } = makeService([page, linked]);
    const matches = await service.findSameWorkBooks({ identity: {}, fromBookIds: [1], medium: 'audiobook' }, null);
    expect(matches).toEqual([{ bookId: 2, libraryId: 1, confidence: 'certain', matchedOn: 'link', viaBookId: 1, media: ['audiobook'] }]);
  });

  it('counts a linked edition in another language, or of unknown language, only as probable', async () => {
    const page = book({ bookId: 1, title: 'Dune', formats: ['epub'], linkGroupId: 5, language: 'fr' });
    const english = book({ bookId: 2, title: 'Dune', formats: ['m4b'], linkGroupId: 5, language: 'en' });
    const unknown = book({ bookId: 3, title: 'Dune', formats: ['mp3'], linkGroupId: 5 });
    const { service } = makeService([page, english, unknown]);
    const matches = await service.findSameWorkBooks({ identity: {}, fromBookIds: [1], medium: 'audiobook' }, null);
    expect(matches.map((match) => [match.bookId, match.confidence, match.matchedOn])).toEqual([
      [2, 'probable', 'link'],
      [3, 'probable', 'link'],
    ]);
  });

  it('reaches a linked edition through a matched book, carrying its confidence', async () => {
    const ebook = book({ bookId: 3, title: 'Dune', authors: ['Frank Herbert'], formats: ['epub'], linkGroupId: 9 });
    const audio = book({ bookId: 4, title: 'Dune (Unabridged) Narrated', authors: ['Narrator Person'], formats: ['m4b'], linkGroupId: 9 });
    const { service } = makeService([ebook, audio]);
    const [match] = await service.findSameWorkBooks({ identity: { title: 'Dune', authors: ['F. Herbert'] }, medium: 'audiobook' }, null);
    expect(match).toEqual({ bookId: 4, libraryId: 1, confidence: 'probable', matchedOn: 'link', viaBookId: 3, media: ['audiobook'] });
  });

  it('keeps the strongest reason when a book matches several ways', async () => {
    const { service } = makeService([harpmanEbook]);
    const [match] = await service.findSameWorkBooks(
      { identity: { isbns: ['9781473570801'], title: 'I Who Have Never Known Men', authors: ['Jacqueline Harpman'], language: 'en' } },
      null,
    );
    expect(match).toMatchObject({ confidence: 'certain', matchedOn: 'isbn' });
  });

  it('only returns books the viewer can see, and ignores a source book they cannot', async () => {
    const { service, repo } = makeService([harpmanEbook, harpmanAudiobook]);
    const visibility = { libraryIds: [14] };
    expect(await service.findSameWorkBooks({ identity: { isbns: ['9781473570801'] }, medium: 'ebook' }, visibility)).toEqual([]);
    expect(await service.findSameWorkBooks({ identity: {}, fromBookIds: [2588], medium: 'audiobook' }, visibility)).toEqual([]);
    expect(repo.findCandidates).toHaveBeenCalledWith(expect.anything(), visibility);
    expect(repo.findBooks).toHaveBeenCalledWith([2588], visibility);
  });

  it('never returns the source book or an excluded one', async () => {
    const twin = book({ ...harpmanEbook, bookId: 2704 });
    const { service } = makeService([harpmanEbook, twin]);
    const matches = await service.findSameWorkBooks({ identity: {}, fromBookIds: [2588], excludeBookIds: [2704] }, null);
    expect(matches).toEqual([]);
  });

  it('answers a batch with one candidate query', async () => {
    const { service, repo } = makeService([harpmanEbook, harpmanAudiobook]);
    const [first, second] = await service.findSameWorkBooksMany(
      [
        { identity: { isbns: ['9781473570801'] }, medium: 'ebook' },
        { identity: { isbns: ['9781945492624'] }, medium: 'audiobook' },
      ],
      null,
    );
    expect(first.map((match) => match.bookId)).toEqual([2588]);
    expect(second.map((match) => match.bookId)).toEqual([6618]);
    expect(repo.findCandidates).toHaveBeenCalledTimes(1);
  });
});

describe('WorkMatchService.describeBooks', () => {
  it('reads each book once, with its title, authors and media, within what the viewer can see', async () => {
    const { service, repo } = makeService([harpmanEbook, harpmanAudiobook]);

    await expect(service.describeBooks([2588, 6618, 2588], { libraryIds: [16] })).resolves.toEqual([
      {
        bookId: 2588,
        libraryId: 16,
        title: 'I Who Have Never Known Men',
        subtitle: null,
        authors: ['Jacqueline Harpman'],
        language: 'en',
        abridged: false,
        media: ['ebook'],
      },
    ]);
    expect(repo.findBooks).toHaveBeenCalledWith([2588, 6618], { libraryIds: [16] });
  });
});

describe('workVisibilityFor', () => {
  const filters = { includeTagIds: [9], excludeTagIds: [], includeGenreIds: [], excludeGenreIds: [] };

  it('applies content filters to an ordinary user', () => {
    expect(workVisibilityFor({ isSuperuser: false, contentFilters: filters }, [1])).toEqual({ libraryIds: [1], contentFilters: filters });
  });

  it('applies none to a superuser or when the caller looks past them', () => {
    expect(workVisibilityFor({ isSuperuser: true, contentFilters: filters }, null)).toEqual({ libraryIds: null });
    expect(workVisibilityFor({ isSuperuser: false, contentFilters: filters }, [1], { ignoreContentFilters: true })).toEqual({ libraryIds: [1] });
  });

  it('fills in rule lists a partial rule set leaves out', () => {
    expect(workVisibilityFor({ isSuperuser: false, contentFilters: {} as never }, [1])).toEqual({
      libraryIds: [1],
      contentFilters: { includeTagIds: [], excludeTagIds: [], includeGenreIds: [], excludeGenreIds: [] },
    });
  });
});
