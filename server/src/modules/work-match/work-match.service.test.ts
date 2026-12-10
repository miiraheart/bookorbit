import { fileEditionKey, workKeys, workProbe } from './work-match-keys';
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
            [...keys.surnames].some((surname) => probe.surnames.includes(surname)) ||
            (probe.titles ?? []).some((pattern) => new RegExp(`^${pattern.replaceAll('%', '.*')}`, 'i').test(row.title ?? ''))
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

/** Books in the copy of the live shelf that carry one ISBN under two titles, each stating its language. */
const SHARED_ISBN_TITLES = [
  { isbn: '9781529355529', language: 'en', authors: ['Sunya Mara'], shelf: 'The Darkening', other: 'The Lightstruck' },
  {
    isbn: '9781955017220',
    language: 'en',
    authors: ['Kathy Lockheart'],
    shelf: 'Secret Vendetta (Vendetta Duet Book 1)',
    other: 'Silent Vendetta (Vendetta Duet Book 2)',
  },
  { isbn: '9782264019936', language: 'fr', authors: ['Gill, Anton'], shelf: "La cité de l'horizon", other: 'La cité des rêves' },
  { isbn: '9780060914349', language: 'en', authors: ['Ursula K. Le Guin'], shelf: 'The Rule of Names', other: 'The Word of Unbinding' },
  {
    isbn: '9782264007810',
    language: 'fr',
    authors: ['van Gulik, Robert'],
    shelf: "Le Juge Ti à l'oeuvre (Partie 1)",
    other: "Le Juge Ti à l'oeuvre (Partie 2)",
  },
];

describe('WorkMatchService.findSameWorkBooks', () => {
  it('finds a book by ISBN as certain', async () => {
    const { service } = makeService([harpmanEbook]);
    const matches = await service.findSameWorkBooks(
      {
        identity: { isbns: ['978-1-4735-7080-1'], title: 'I Who Have Never Known Men', authors: ['Jacqueline Harpman'], language: 'English' },
        medium: 'ebook',
      },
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

  it('counts an edition linked to the book asked about as certain when its language is unknown, and still returns one in another language as probable', async () => {
    const page = book({ bookId: 1, title: 'Dune', formats: ['epub'], linkGroupId: 5, language: 'fr' });
    const english = book({ bookId: 2, title: 'Dune', formats: ['m4b'], linkGroupId: 5, language: 'en' });
    const unknown = book({ bookId: 3, title: 'Dune (Unabridged)', formats: ['mp3'], linkGroupId: 5, language: 'eee' });
    const { service } = makeService([page, english, unknown]);
    const matches = await service.findSameWorkBooks({ identity: {}, fromBookIds: [1], medium: 'audiobook' }, null);
    expect(matches.map((match) => [match.bookId, match.confidence, match.matchedOn])).toEqual([
      [3, 'certain', 'link'],
      [2, 'probable', 'link'],
    ]);
  });

  it('counts a linked edition whose title alone states a volume as certain, but not two different volumes', async () => {
    const page = book({ bookId: 1, title: 'The Final Empire', formats: ['epub'], linkGroupId: 5, language: 'en' });
    const labelled = book({ bookId: 2, title: 'The Final Empire: Mistborn Book 1', formats: ['m4b'], linkGroupId: 5 });
    const other = book({ bookId: 3, title: 'Saga (Volume 2)', formats: ['m4b'], linkGroupId: 6 });
    const volumeOne = book({ bookId: 4, title: 'Saga (Volume 1)', formats: ['epub'], linkGroupId: 6 });
    const { service } = makeService([page, labelled, other, volumeOne]);
    const [mistborn] = await service.findSameWorkBooks({ identity: {}, fromBookIds: [1], medium: 'audiobook' }, null);
    expect(mistborn).toMatchObject({ bookId: 2, confidence: 'certain', matchedOn: 'link' });
    const [saga] = await service.findSameWorkBooks({ identity: {}, fromBookIds: [4], medium: 'audiobook' }, null);
    expect(saga).toMatchObject({ bookId: 3, confidence: 'probable', matchedOn: 'link' });
  });

  it('counts a named plain EPUB only as probable when the file filed under its title says abridged, one part or another volume', async () => {
    const page = book({ bookId: 1, title: 'Dune', authors: ['Frank Herbert'], formats: ['epub'], linkGroupId: 5 });
    const linked = book({ bookId: 2, title: 'Dune', authors: ['Frank Herbert'], formats: ['pdf'], linkGroupId: 5 });
    const imported = book({ bookId: 10, title: 'Dune', authors: ['Frank Herbert'], formats: ['m4b'] });
    const { service } = makeService([page, linked, imported]);
    const ask = (fileEdition: ReturnType<typeof fileEditionKey>) =>
      service.findSameWorkBooks({ identity: {}, fromBookIds: [10], namedBookIds: [1], medium: 'ebook', fileEdition }, null);

    expect(await ask(null)).toEqual([
      expect.objectContaining({ bookId: 1, confidence: 'certain', matchedOn: 'named' }),
      expect.objectContaining({ bookId: 2, confidence: 'certain', matchedOn: 'link' }),
    ]);
    for (const fileEdition of [
      fileEditionKey(null, 'Frank Herbert - Dune (Abridged) 2007 64kbps'),
      fileEditionKey({ title: 'Dune', abridged: true }, null),
      fileEditionKey({ title: 'Dune, Part One' }, null),
      fileEditionKey(null, 'Dune Chronicles Books 1-3 Box Set'),
      fileEditionKey(null, 'Dune Part 1 of 2'),
    ]) {
      expect(await ask(fileEdition)).toEqual([
        expect.objectContaining({ bookId: 1, confidence: 'probable', matchedOn: 'named', conflict: 'edition' }),
        expect.objectContaining({ bookId: 2, confidence: 'probable', matchedOn: 'link' }),
      ]);
    }
    for (const fileEdition of [
      fileEditionKey({ title: 'Dune (Unabridged)' }, 'Frank Herbert - Dune [2007] Unabridged 128kbps m4b'),
      fileEditionKey({ title: 'Dune (Dune Chronicles, Book 1)' }, null),
      fileEditionKey({ title: 'Dune - 01' }, null),
      fileEditionKey({ title: '01 Dune' }, null),
      fileEditionKey({ title: 'Dune (2007)' }, 'Frank Herbert - Dune 2007 64kbps'),
    ]) {
      expect(await ask(fileEdition)).toEqual([expect.objectContaining({ bookId: 1, confidence: 'certain' }), expect.objectContaining({ bookId: 2 })]);
    }
  });

  it('reads a book of several tracks titled after its first as the work, but not a single file or a set that names another part', async () => {
    const ebook = book({ bookId: 1, title: 'Braiding Sweetgrass', authors: ['Robin Wall Kimmerer'], formats: ['epub'], language: 'en' });
    const audiobook = (title: string, fileCount: number) =>
      book({
        bookId: 2,
        libraryId: 2,
        title,
        authors: ['Robin Wall Kimmerer'],
        formats: ['mp3'],
        fileCount,
        language: 'en',
        providerIds: [{ provider: 'audible', id: 'B086KV4MF5' }],
      });
    const ask = async (title: string, fileCount: number) => {
      const { service } = makeService([{ ...ebook, providerIds: [{ provider: 'audible', id: 'B086KV4MF5' }] }, audiobook(title, fileCount)]);
      return service.findSameWorkBooks({ identity: {}, fromBookIds: [2], medium: 'ebook' }, null);
    };

    expect(await ask('Braiding Sweetgrass - Part 01', 17)).toEqual([
      expect.objectContaining({ bookId: 1, confidence: 'certain', matchedOn: 'provider' }),
    ]);
    expect(await ask('The Caves of Steel Disc 1', 6)).toEqual([expect.objectContaining({ bookId: 1, confidence: 'certain', matchedOn: 'provider' })]);
    expect(await ask('Braiding Sweetgrass - Part 01', 1)).toEqual([expect.objectContaining({ bookId: 1, confidence: 'probable' })]);
    expect(await ask('Braiding Sweetgrass, Part 2', 17)).toEqual([expect.objectContaining({ bookId: 1, confidence: 'probable' })]);
  });

  it('returns a named book, and the books linked to it, as certain unless the editions conflict, saying which side conflicts', async () => {
    const imported = book({ bookId: 10, title: 'Dune', formats: ['m4b'] });
    const named = book({ bookId: 1, libraryId: 19, title: 'Dune', formats: ['epub'], language: 'en', linkGroupId: 5 });
    const linkedEbook = book({ bookId: 2, title: 'Dune', formats: ['pdf'], linkGroupId: 5 });
    const { service } = makeService([imported, named, linkedEbook]);
    const matches = await service.findSameWorkBooks({ identity: {}, fromBookIds: [10], namedBookIds: [1], medium: 'ebook' }, null);
    expect(matches).toEqual([
      { bookId: 1, libraryId: 19, confidence: 'certain', matchedOn: 'named', viaBookId: null, media: ['ebook'] },
      { bookId: 2, libraryId: 1, confidence: 'certain', matchedOn: 'link', viaBookId: 1, media: ['ebook'] },
    ]);

    const french = makeService([{ ...imported, language: 'fr' }, named]);
    const [frenchMatch] = await french.service.findSameWorkBooks({ identity: {}, fromBookIds: [10], namedBookIds: [1], medium: 'ebook' }, null);
    expect(frenchMatch).toEqual({
      bookId: 1,
      libraryId: 19,
      confidence: 'probable',
      matchedOn: 'named',
      viaBookId: null,
      media: ['ebook'],
      conflict: 'language',
    });
  });

  it('ignores a named book the viewer cannot see, or one in the wrong medium', async () => {
    const named = book({ bookId: 1, libraryId: 19, title: 'Dune', formats: ['epub'] });
    const { service } = makeService([named]);
    expect(await service.findSameWorkBooks({ identity: {}, namedBookIds: [1], medium: 'ebook' }, { libraryIds: [14] })).toEqual([]);
    expect(await service.findSameWorkBooks({ identity: {}, namedBookIds: [1], medium: 'audiobook' }, null)).toEqual([]);
  });

  it('counts an ISBN shared within the medium the identity asks for as certain without a stated language, beside the same title and author', async () => {
    const unknownShelf = book({ ...harpmanEbook, language: 'eee' });
    const { service } = makeService([unknownShelf]);
    const [match] = await service.findSameWorkBooks(
      {
        identity: { isbns: ['9781473570801'], title: 'I Who Have Never Known Men', authors: ['Jacqueline Harpman'] },
        medium: 'ebook',
        identityMedium: 'ebook',
      },
      null,
    );
    expect(match).toMatchObject({ bookId: 2588, confidence: 'certain', matchedOn: 'isbn' });
    const [untitled] = await service.findSameWorkBooks({ identity: { isbns: ['9781473570801'] }, medium: 'ebook', identityMedium: 'ebook' }, null);
    expect(untitled).toMatchObject({ bookId: 2588, confidence: 'probable', matchedOn: 'isbn' });

    const english = makeService([harpmanEbook]);
    const french = await english.service.findSameWorkBooks(
      { identity: { isbns: ['9781473570801'], language: 'fr' }, medium: 'ebook', identityMedium: 'ebook' },
      null,
    );
    expect(french).toEqual([expect.objectContaining({ confidence: 'probable' })]);
    const abridged = await service.findSameWorkBooks(
      { identity: { isbns: ['9781473570801'], title: 'I Who Have Never Known Men (Abridged)' }, medium: 'ebook', identityMedium: 'ebook' },
      null,
    );
    expect(abridged).toEqual([expect.objectContaining({ confidence: 'probable' })]);
  });

  it('keeps an ISBN shared within one medium probable when the titles differ and a side does not say its language', async () => {
    const twilight = book({
      bookId: 1,
      title: 'Twilight',
      authors: ['Stephenie Meyer'],
      isbn13: '9780316015844',
      formats: ['epub'],
      language: 'eee',
    });
    const empire = book({ bookId: 2, title: 'Empire', authors: ['Kevin J. Anderson'], isbn13: '9780765320728', formats: ['epub'], language: 'und' });
    const { service } = makeService([twilight, empire]);
    const ask = (title: string, authors: string[], isbn: string) =>
      service.findSameWorkBooks({ identity: { isbns: [isbn], title, authors }, medium: 'ebook', identityMedium: 'ebook' }, null);
    expect(await ask('Breaking Dawn', ['Stephenie Meyer'], '9780316015844')).toEqual([
      expect.objectContaining({ bookId: 1, confidence: 'probable', matchedOn: 'isbn' }),
    ]);
    expect(await ask('Hidden Empire', ['Kevin J. Anderson'], '9780765320728')).toEqual([
      expect.objectContaining({ bookId: 2, confidence: 'probable', matchedOn: 'isbn' }),
    ]);
    expect(await ask('Twilight', ['Stephenie Meyer'], '9780316015844')).toEqual([
      expect.objectContaining({ bookId: 1, confidence: 'certain', matchedOn: 'isbn' }),
    ]);
    const scanned = book({
      bookId: 3,
      libraryId: 17,
      title: 'Breaking Dawn',
      authors: ['Stephenie Meyer'],
      isbn13: '9780316015844',
      formats: ['epub'],
    });
    const fromShelf = makeService([twilight, scanned]);
    expect(await fromShelf.service.findSameWorkBooks({ identity: {}, fromBookIds: [3] }, null)).toEqual([
      expect.objectContaining({ bookId: 1, confidence: 'probable', matchedOn: 'isbn' }),
    ]);
  });

  it.each(SHARED_ISBN_TITLES)(
    'keeps an ISBN shared by $shelf and $other probable even though both state $language, and certain only under the same title',
    async ({ isbn, language, authors, shelf, other }) => {
      const shelved = book({ bookId: 1, libraryId: 16, title: shelf, authors, isbn13: isbn, formats: ['epub'], language });
      const scanned = book({ bookId: 2, libraryId: 17, title: other, authors, isbn13: isbn, formats: ['epub'], language });
      const { service } = makeService([shelved, scanned]);
      const ask = (title: string) =>
        service.findSameWorkBooks(
          { identity: { isbns: [isbn], title, authors, language }, medium: 'ebook', identityMedium: 'ebook', excludeBookIds: [2] },
          null,
        );

      expect(await ask(other)).toEqual([expect.objectContaining({ bookId: 1, confidence: 'probable', matchedOn: 'isbn' })]);
      expect(await ask(shelf)).toEqual([expect.objectContaining({ bookId: 1, confidence: 'certain', matchedOn: 'isbn' })]);
      expect(await service.findSameWorkBooks({ identity: {}, fromBookIds: [2] }, null)).toEqual([
        expect.objectContaining({ bookId: 1, confidence: 'probable', matchedOn: 'isbn' }),
      ]);
    },
  );

  it('does not reach the audiobook linked to The Lightstruck from the page of The Darkening, which shares its ISBN, while the Lightstruck page still owns it', async () => {
    const darkening = book({
      bookId: 2606,
      libraryId: 16,
      title: 'The Darkening',
      authors: ['Sunya Mara'],
      isbn13: '9781529355529',
      formats: ['epub'],
      language: 'en',
    });
    const lightstruck = book({ ...darkening, bookId: 2607, title: 'The Lightstruck', linkGroupId: 99 });
    const lightstruckAudio = book({
      bookId: 2499,
      libraryId: 14,
      title: 'The Lightstruck',
      authors: ['Sunya Mara'],
      formats: ['mp3'],
      language: 'English',
      linkGroupId: 99,
    });
    const { service } = makeService([darkening, lightstruck, lightstruckAudio]);
    const fromPage = (bookId: number, title: string) =>
      service.findSameWorkBooks(
        { identity: { isbns: ['9781529355529'], title, authors: ['Sunya Mara'], language: 'en' }, fromBookIds: [bookId], medium: 'audiobook' },
        null,
      );

    expect(await fromPage(2606, 'The Darkening')).toEqual([
      expect.objectContaining({ bookId: 2499, confidence: 'probable', matchedOn: 'link', viaBookId: 2607 }),
    ]);
    expect(await fromPage(2607, 'The Lightstruck')).toEqual([
      expect.objectContaining({ bookId: 2499, confidence: 'certain', matchedOn: 'link', viaBookId: 2607 }),
    ]);
  });

  it('reads an ISBN not known to name the medium asked for as a key when asked to: certain beside the same title and author unless languages or editions conflict, otherwise only an edition id makes it certain', async () => {
    const { service } = makeService([harpmanEbook]);
    const ask = (identity: Parameters<typeof service.findSameWorkBooks>[0]['identity'], identityMedium: 'ebook' | null = null) =>
      service.findSameWorkBooks({ identity, medium: 'ebook', identityMedium, onlySameMediumIsbnsCount: true }, null);
    const sameEverything = { isbns: ['9781473570801'], title: 'I Who Have Never Known Men', authors: ['Jacqueline Harpman'], language: 'en' };
    const certainIsbn = [expect.objectContaining({ bookId: 2588, confidence: 'certain', matchedOn: 'isbn' })];
    const probableIsbn = [expect.objectContaining({ bookId: 2588, confidence: 'probable', matchedOn: 'isbn' })];
    expect(await ask(sameEverything)).toEqual(certainIsbn);
    expect(await ask({ ...sameEverything, language: null })).toEqual(certainIsbn);
    expect(await ask(sameEverything, 'ebook')).toEqual(certainIsbn);
    expect(await ask({ ...sameEverything, language: 'fr' })).toEqual(probableIsbn);
    expect(await ask({ ...sameEverything, title: 'I Who Have Never Known Men (Abridged)' })).toEqual(probableIsbn);
    expect(await ask({ isbns: sameEverything.isbns, language: 'en' })).toEqual(probableIsbn);
    expect(await ask({ ...sameEverything, title: 'The Lost' })).toEqual(probableIsbn);
    expect(await ask({ ...sameEverything, title: 'The Lost', providerIds: [{ provider: 'goodreads', id: '60811826' }] })).toEqual(certainIsbn);
    expect(await service.findSameWorkBooks({ identity: sameEverything, medium: 'ebook' }, null)).toEqual(certainIsbn);

    const page = book({ ...harpmanEbook, bookId: 1, libraryId: 19 });
    const stamped = book({ ...harpmanEbook, bookId: 2, providerIds: [], formats: ['m4b'] });
    const fromPage = makeService([page, stamped]);
    const [audiobook] = await fromPage.service.findSameWorkBooks(
      { identity: sameEverything, fromBookIds: [1], medium: 'audiobook', onlySameMediumIsbnsCount: true },
      null,
    );
    expect(audiobook).toMatchObject({ bookId: 2, confidence: 'certain', matchedOn: 'isbn' });
  });

  it('recalls a book stored with a subtitle from its title alone only when asked to, only as probable, and only beside a whole author name', async () => {
    const bailey = book({
      bookId: 1841,
      libraryId: 9,
      title: 'Because We Are Bad',
      subtitle: 'OCD and a Girl Lost in Thought',
      authors: ['Lily Bailey'],
      isbn13: '9780062696182',
      formats: ['m4b'],
    });
    const { service } = makeService([bailey]);
    const ask = (identity: Parameters<typeof service.findSameWorkBooks>[0]['identity'], recallTitleHead = true) =>
      service.findSameWorkBooks({ identity, medium: 'audiobook', onlySameMediumIsbnsCount: true, recallTitleHead }, null);
    const typed = { title: 'Because We Are Bad', authors: ['Lily Bailey'] };
    expect(await ask(typed)).toEqual([expect.objectContaining({ bookId: 1841, confidence: 'probable', matchedOn: 'title' })]);
    expect(await ask({ ...typed, authors: ['Bailey, Lily'], language: 'en' })).toEqual([
      expect.objectContaining({ bookId: 1841, confidence: 'probable' }),
    ]);
    expect(await ask({ ...typed, isbns: ['9780062696182'] })).toEqual([
      expect.objectContaining({ bookId: 1841, confidence: 'probable', matchedOn: 'isbn' }),
    ]);
    expect(await ask(typed, false)).toEqual([]);
    expect(await ask({ ...typed, authors: ['Anna Bailey'] })).toEqual([]);
    expect(await ask({ ...typed, title: 'Because We Are Bad: Another Subtitle' })).toEqual([]);
  });

  it('recalls a book from a title typed with no author, probing its words, only when asked to and only as probable', async () => {
    const bailey = book({
      bookId: 1841,
      libraryId: 9,
      title: 'Because We Are Bad',
      subtitle: 'OCD and a Girl Lost in Thought',
      authors: ['Lily Bailey'],
      formats: ['m4b'],
    });
    const other = book({ bookId: 1842, libraryId: 9, title: 'Because We Are Bad Too', authors: ['Someone Else'], formats: ['m4b'] });
    const { service, repo } = makeService([bailey, other]);
    const ask = (title: string, recallTitleHead = true) =>
      service.findSameWorkBooks({ identity: { title }, medium: 'audiobook', onlySameMediumIsbnsCount: true, recallTitleHead }, null);

    expect(await ask('Because We Are Bad')).toEqual([expect.objectContaining({ bookId: 1841, confidence: 'probable', matchedOn: 'title' })]);
    expect(repo.findCandidates).toHaveBeenLastCalledWith(expect.objectContaining({ titles: ['Because%We%Are%Bad%'] }), null);
    expect(await ask('Because We Are Bad: OCD and a Girl Lost in Thought')).toEqual([
      expect.objectContaining({ bookId: 1841, confidence: 'probable' }),
    ]);
    expect(await ask('Because We Are Bad', false)).toEqual([]);
    expect(repo.findCandidates).toHaveBeenLastCalledWith(expect.not.objectContaining({ titles: expect.anything() }), null);
    expect(await ask('Because We Are')).toEqual([]);
  });

  it("reads an ISBN the book asked about carries as that book's medium, so an audiobook stamped with the ebook's ISBN stays probable", async () => {
    const ebook = book({ bookId: 1, isbn13: '9781473570801', formats: ['epub'], title: 'Men' });
    const stamped = book({ bookId: 2, isbn13: '9781473570801', formats: ['m4b'], title: 'Men' });
    const both = book({ bookId: 3, isbn13: '9780441013593', formats: ['epub', 'm4b'], title: 'Dune' });
    const audio = book({ bookId: 4, isbn13: '9780441013593', formats: ['mp3'], title: 'Dune' });
    const { service } = makeService([ebook, stamped, both, audio]);
    const ask = (fromBookIds: number[], isbns: string[]) =>
      service.findSameWorkBooks({ identity: { isbns }, fromBookIds, medium: 'audiobook', identityMedium: 'audiobook' }, null);
    expect(await ask([1], ['9781473570801'])).toEqual([expect.objectContaining({ bookId: 2, confidence: 'probable', matchedOn: 'isbn' })]);
    expect(await ask([3], ['9780441013593'])).toEqual([expect.objectContaining({ bookId: 4, confidence: 'probable', matchedOn: 'isbn' })]);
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
