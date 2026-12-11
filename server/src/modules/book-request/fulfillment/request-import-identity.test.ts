import type { BookDockMetadata } from '@bookorbit/types';

import { mergeBookDockMetadata } from '../../book-dock/book-dock-finalize.service';
import type { BookIdentity } from '../book-request.repository';
import { workTitleKey } from '../../work-match/work-match-keys';
import { requestImportIdentity } from './request-import-identity';

type IdentityRequest = Parameters<typeof requestImportIdentity>[0];

/** Request 109 as it was made from the Requests page. */
const HARPMAN_REQUEST: IdentityRequest = {
  title: 'I Who Have Never Known Men',
  subtitle: null,
  authors: ['Jacqueline Harpman', 'Ros Schwartz', 'Sophie Mackintosh'],
  isbn10: '',
  isbn13: '9781473570801',
  providerKey: 'amazon',
  providerId: 'B09QJ8L8FF',
  metadataSources: [],
};

/** What the m4b's own tags said: no ISBN. */
const HARPMAN_TAGS = {
  title: 'I Who Have Never Known Men (Unabridged)',
  authors: ['Jacqueline Harpman'],
  publisher: 'Echo Point',
} as BookDockMetadata;

/** What the unattended Google lookup filed book 6618 with. */
const HARPMAN_LOOKUP = {
  title: 'I Who Have Never Known Men',
  authors: ['TRN Harpman'],
  isbn13: '9781945492624',
  isbn10: '1945492627',
  publisher: 'Transit Books',
  publishedYear: 2022,
  googleBooksId: 'KNpezwEACAAJ',
  description: 'A woman in a cage.',
} as BookDockMetadata;

function filedAs(
  request: IdentityRequest,
  embedded: BookDockMetadata | null,
  fetched: BookDockMetadata | null,
  source: BookIdentity | null = null,
): BookDockMetadata | null {
  return mergeBookDockMetadata(embedded, mergeBookDockMetadata(fetched, requestImportIdentity(request, embedded, fetched, source), null), null);
}

describe('requestImportIdentity', () => {
  it("files the Harpman audiobook under the request's author, and under neither the request's ISBN nor the lookup's", () => {
    const filed = filedAs(HARPMAN_REQUEST, HARPMAN_TAGS, HARPMAN_LOOKUP);

    expect(filed).toMatchObject({
      title: 'I Who Have Never Known Men',
      authors: ['Jacqueline Harpman'],
      isbn13: null,
      isbn10: null,
    });
    expect(filed?.amazonId ?? null).toBeNull();
  });

  it("never files the request's ISBN as the file's own: an audiobook asked for from an ebook carries the ebook's", () => {
    expect(requestImportIdentity({ ...HARPMAN_REQUEST, isbn10: '1473570808' }, HARPMAN_TAGS)).not.toHaveProperty('isbn13');
    expect(filedAs(HARPMAN_REQUEST, HARPMAN_TAGS, null)?.isbn13 ?? null).toBeNull();
    expect(filedAs(HARPMAN_REQUEST, { ...HARPMAN_TAGS, isbn13: '9780441013593' } as BookDockMetadata, null)).toMatchObject({
      isbn13: '9780441013593',
      isbn10: '0441013597',
    });
  });

  it('still takes the fields the request says nothing about from a lookup that agrees with it', () => {
    const filed = filedAs(HARPMAN_REQUEST, HARPMAN_TAGS, { ...HARPMAN_LOOKUP, isbn13: '9781473570801', isbn10: null } as BookDockMetadata);

    expect(filed).toMatchObject({ description: 'A woman in a cage.', publisher: 'Transit Books' });
  });

  it("keeps the cover, blurb and language of a lookup that found another edition off the book, falling back to the file's", () => {
    const otherEdition = { ...HARPMAN_LOOKUP, coverUrl: 'https://covers.example/transit.jpg', language: 'fr' } as BookDockMetadata;

    expect(filedAs(HARPMAN_REQUEST, HARPMAN_TAGS, otherEdition)).toMatchObject({ coverUrl: null, description: null, language: null });
    expect(
      filedAs(HARPMAN_REQUEST, { ...HARPMAN_TAGS, description: 'From the tags.', language: 'en' } as BookDockMetadata, otherEdition),
    ).toMatchObject({ coverUrl: null, description: 'From the tags.', language: 'en' });
  });

  it("keeps the language, cover, blurb and own ISBN of the audiobook a lookup found for a request made from the ebook's page", () => {
    const ebook = { isbn13: '9781473570801', isbn10: null, authors: ['Jacqueline Harpman'] };
    const audiobook = { ...HARPMAN_LOOKUP, coverUrl: 'https://covers.example/audio.jpg', language: 'en' } as BookDockMetadata;

    expect(filedAs(HARPMAN_REQUEST, HARPMAN_TAGS, audiobook, ebook)).toMatchObject({
      coverUrl: 'https://covers.example/audio.jpg',
      description: 'A woman in a cage.',
      language: 'en',
      isbn13: '9781945492624',
    });
    const otherAuthor = { ...audiobook, authors: ['Jacqueline Wilson'] } as BookDockMetadata;
    expect(filedAs(HARPMAN_REQUEST, HARPMAN_TAGS, otherAuthor, ebook)).toMatchObject({
      coverUrl: null,
      description: null,
      language: null,
      isbn13: null,
    });
  });

  it("drops the cover, blurb and language of a lookup whose authors share no surname with the request's", () => {
    const filed = filedAs({ ...HARPMAN_REQUEST, isbn13: null }, HARPMAN_TAGS, {
      ...HARPMAN_LOOKUP,
      authors: ['Jacqueline Wilson'],
      coverUrl: 'https://covers.example/wilson.jpg',
      language: 'en',
    } as BookDockMetadata);

    expect(filed).toMatchObject({ coverUrl: null, description: null, language: null });
  });

  it('leaves nothing a lookup that found another edition says on the book, subtitle and series included', () => {
    const otherEdition = {
      ...HARPMAN_LOOKUP,
      subtitle: 'A Novel of the Cage',
      seriesName: 'Transit Classics',
      seriesIndex: 0,
      seriesMemberships: [{ seriesName: 'Transit Classics', seriesIndex: 0 }],
      genres: ['Dystopia'],
      abridged: false,
      pageCount: 208,
      durationSeconds: 21600,
      communityRatings: [{ provider: 'google', rating: 4.1 }],
    } as BookDockMetadata;

    const filed = filedAs(HARPMAN_REQUEST, HARPMAN_TAGS, otherEdition);

    expect(filed).toMatchObject({
      title: 'I Who Have Never Known Men',
      authors: ['Jacqueline Harpman'],
      subtitle: null,
      seriesName: null,
      seriesIndex: null,
      seriesMemberships: null,
      genres: [],
      abridged: null,
      pageCount: null,
      durationSeconds: null,
      communityRatings: null,
      publisher: 'Echo Point',
      publishedYear: null,
      description: null,
      isbn13: null,
    });
  });

  it("clears a wrong lookup's chapters rather than filing an empty list, and keeps the file's own duration however it was tagged", () => {
    const lookup = { ...HARPMAN_LOOKUP, chapters: [{ title: 'One', startMs: 0 }], durationSeconds: 21600 } as BookDockMetadata;
    const tags = { ...HARPMAN_TAGS, duration: 18000 } as unknown as BookDockMetadata;

    const identity = requestImportIdentity(HARPMAN_REQUEST, tags, lookup);

    expect(identity.chapters).toBeNull();
    expect(identity.durationSeconds).toBe(18000);
  });

  it("drops a lookup that found another title by other people, even for a request made from the book's page", () => {
    const dune = { ...HARPMAN_REQUEST, title: 'Dune', authors: ['Frank Herbert'], isbn13: '9780441013593', providerKey: null, providerId: null };
    const ebook = { isbn13: '9780441013593', isbn10: null, authors: ['Frank Herbert'] };
    const houseAtreides = {
      title: 'Dune',
      subtitle: 'House Atreides',
      authors: ['Brian Herbert', 'Kevin J. Anderson'],
      isbn13: '9780553580273',
      seriesName: 'Prelude to Dune',
      seriesIndex: 1,
      coverUrl: 'https://covers.example/atreides.jpg',
      description: 'Before Dune.',
      language: 'en',
    } as BookDockMetadata;

    const filed = filedAs(dune, { title: 'Dune (Unabridged)', authors: ['Frank Herbert'] } as BookDockMetadata, houseAtreides, ebook);

    expect(filed).toMatchObject({
      title: 'Dune',
      subtitle: null,
      seriesName: null,
      seriesIndex: null,
      coverUrl: null,
      description: null,
      language: null,
    });
    expect(workTitleKey(filed?.title, filed?.subtitle)?.full).toBe('dune');
  });

  it('keeps a lookup that puts the series before the title, when it names the same author', () => {
    const request = {
      ...HARPMAN_REQUEST,
      title: 'The Final Empire',
      authors: ['Brandon Sanderson'],
      isbn13: null,
      providerKey: null,
      providerId: null,
    };
    const ebook = { isbn13: '9780765311788', isbn10: null, authors: ['Brandon Sanderson'] };
    const lookup = {
      title: 'Mistborn',
      subtitle: 'The Final Empire',
      authors: ['Brandon Sanderson'],
      coverUrl: 'https://covers.example/mistborn.jpg',
    } as BookDockMetadata;

    expect(filedAs(request, null, lookup, ebook)).toMatchObject({ coverUrl: 'https://covers.example/mistborn.jpg' });
  });

  it("takes a lookup that found the file's own ISBN as agreeing, though the request listed another edition's", () => {
    const tags = { ...HARPMAN_TAGS, isbn13: '9781945492624' } as BookDockMetadata;
    const lookup = { ...HARPMAN_LOOKUP, authors: ['Jacqueline Harpman'], coverUrl: 'https://covers.example/own.jpg' } as BookDockMetadata;

    expect(filedAs(HARPMAN_REQUEST, tags, lookup)).toMatchObject({ coverUrl: 'https://covers.example/own.jpg', googleBooksId: 'KNpezwEACAAJ' });
  });

  it("drops the provider ids of a lookup that found another edition, as Google's Transit Books record for 6618 was", () => {
    const filed = filedAs(HARPMAN_REQUEST, HARPMAN_TAGS, { ...HARPMAN_LOOKUP, hardcoverId: 'i-who-have-never-known-men' } as BookDockMetadata);

    expect(filed?.googleBooksId).toBeNull();
    expect(filed?.hardcoverId).toBeNull();
    expect(filed?.amazonId ?? null).toBeNull();
  });

  it("drops the provider ids of a lookup whose authors share no surname with the request's", () => {
    const filed = filedAs({ ...HARPMAN_REQUEST, isbn13: null }, HARPMAN_TAGS, {
      ...HARPMAN_LOOKUP,
      authors: ['Jacqueline Wilson'],
    } as BookDockMetadata);

    expect(filed?.googleBooksId).toBeNull();
  });

  it('keeps the provider ids of a lookup that agrees with the request', () => {
    const filed = filedAs(HARPMAN_REQUEST, HARPMAN_TAGS, { ...HARPMAN_LOOKUP, isbn13: '9781473570801', isbn10: null } as BookDockMetadata);

    expect(filed?.googleBooksId).toBe('KNpezwEACAAJ');
  });

  it('counts an ISBN from any edition the request grouped as agreement', () => {
    const filed = filedAs(
      {
        ...HARPMAN_REQUEST,
        metadataSources: [{ providerKey: 'google', providerId: 'KNpezwEACAAJ', providerLabel: 'Google', isbn10: null, isbn13: '9781945492624' }],
      },
      HARPMAN_TAGS,
      HARPMAN_LOOKUP,
    );

    expect(filed?.googleBooksId).toBe('KNpezwEACAAJ');
  });

  it("keeps the file's own provider id when it drops the lookup's", () => {
    const filed = filedAs(
      HARPMAN_REQUEST,
      { ...HARPMAN_TAGS, audibleId: 'B0D6X53T9R' } as BookDockMetadata,
      {
        ...HARPMAN_LOOKUP,
        audibleId: 'B0OTHER',
      } as BookDockMetadata,
    );

    expect(filed?.audibleId).toBe('B0D6X53T9R');
  });

  it("keeps the file's own tags where the request names nothing, rather than the lookup's guess", () => {
    const filed = filedAs(
      { ...HARPMAN_REQUEST, authors: [], isbn13: null, providerKey: null, providerId: null },
      { ...HARPMAN_TAGS, isbn13: '9781473570801' } as BookDockMetadata,
      HARPMAN_LOOKUP,
    );

    expect(filed).toMatchObject({ authors: ['Jacqueline Harpman'], isbn13: '9781473570801', isbn10: '1473570808' });
  });

  it('lets the lookup fill an identity field neither the request nor the file has', () => {
    const filed = filedAs({ ...HARPMAN_REQUEST, isbn13: null }, HARPMAN_TAGS, HARPMAN_LOOKUP);

    expect(filed).toMatchObject({ authors: ['Jacqueline Harpman'], isbn13: '9781945492624' });
  });

  it("never files the request's edition id as the file's own: a print ASIN or a Google volume names another edition", () => {
    expect(requestImportIdentity(HARPMAN_REQUEST, HARPMAN_TAGS)).not.toHaveProperty('amazonId');
    expect(requestImportIdentity({ ...HARPMAN_REQUEST, providerKey: 'google', providerId: 'KNpezwEACAAJ' }, HARPMAN_TAGS)).not.toHaveProperty(
      'googleBooksId',
    );
    expect(filedAs(HARPMAN_REQUEST, { ...HARPMAN_TAGS, amazonId: 'B0AUDIOBOOK' } as BookDockMetadata, null)?.amazonId).toBe('B0AUDIOBOOK');
  });

  it("files the request's work id, which every edition shares", () => {
    expect(requestImportIdentity({ ...HARPMAN_REQUEST, providerKey: 'hardcover', providerId: 'i-who-have-never-known-men' }, null)).toMatchObject({
      hardcoverId: 'i-who-have-never-known-men',
    });
  });

  it('files no ISBN a lookup took from the ebook the audiobook was asked for from, though it agrees with the request', () => {
    const ebook = { isbn13: '9781473570801', isbn10: null, authors: ['Jacqueline Harpman'] };
    const lookup = { ...HARPMAN_LOOKUP, isbn13: '9781473570801', isbn10: '1473570808' } as BookDockMetadata;

    expect(filedAs(HARPMAN_REQUEST, HARPMAN_TAGS, lookup, ebook)).toMatchObject({ isbn13: null, isbn10: null, description: 'A woman in a cage.' });
    expect(filedAs(HARPMAN_REQUEST, HARPMAN_TAGS, lookup)).toMatchObject({ isbn13: '9781473570801' });
    expect(filedAs(HARPMAN_REQUEST, { ...HARPMAN_TAGS, isbn13: '9781529115864' } as BookDockMetadata, lookup, ebook)).toMatchObject({
      isbn13: '9781529115864',
    });
  });

  it("files the request's first author only, not the translator and foreword writer request 109 listed beside her", () => {
    expect(requestImportIdentity(HARPMAN_REQUEST, null).authors).toEqual(['Jacqueline Harpman']);
    expect(requestImportIdentity(HARPMAN_REQUEST, HARPMAN_TAGS).authors).toEqual(['Jacqueline Harpman']);
  });

  it('keeps a co-author the file or the book it was asked from also names', () => {
    const goodOmens = { ...HARPMAN_REQUEST, title: 'Good Omens', authors: ['Terry Pratchett', 'Neil Gaiman', 'Stephen Briggs'] };

    expect(requestImportIdentity(goodOmens, { authors: ['Neil Gaiman', 'Terry Pratchett'] } as BookDockMetadata).authors).toEqual([
      'Terry Pratchett',
      'Neil Gaiman',
    ]);
    expect(
      requestImportIdentity(goodOmens, { authors: ['Terry Pratchett'] } as BookDockMetadata, null, {
        isbn13: null,
        isbn10: null,
        authors: ['Terry Pratchett', 'Neil Gaiman'],
      }).authors,
    ).toEqual(['Terry Pratchett', 'Neil Gaiman']);
  });

  it('spells the author as the shelf book, then the file, does, and never takes a narrator tag for the author', () => {
    const request = { ...HARPMAN_REQUEST, authors: ['Harpman, Jacqueline'] };

    expect(
      requestImportIdentity(request, { authors: ['JACQUELINE HARPMAN'] } as BookDockMetadata, null, {
        isbn13: null,
        isbn10: null,
        authors: ['Jacqueline Harpman'],
      }).authors,
    ).toEqual(['Jacqueline Harpman']);
    expect(requestImportIdentity(request, { authors: ['Jacqueline Harpman'] } as BookDockMetadata).authors).toEqual(['Jacqueline Harpman']);
    expect(
      requestImportIdentity({ ...HARPMAN_REQUEST, authors: ['Frank Herbert'] }, { authors: ['Scott Brick'] } as BookDockMetadata).authors,
    ).toEqual(['Frank Herbert']);
  });

  it('ignores a provider key no book column stores', () => {
    const identity = requestImportIdentity({ ...HARPMAN_REQUEST, providerKey: 'somewhere', providerId: 'x1' }, null);

    expect(Object.values(identity)).not.toContain('x1');
  });

  it('files an EPUB under its own language and ISBN, and nothing of the translation the lookup found', () => {
    const request = {
      ...HARPMAN_REQUEST,
      title: 'Intermezzo',
      authors: ['Sally Rooney'],
      isbn13: null,
      language: 'en',
      providerKey: null,
      providerId: null,
    };
    const epub = { title: 'Intermezzo', authors: ['Sally Rooney'], language: 'en', isbn13: '9780571370009' } as BookDockMetadata;
    const translation = {
      title: 'Intermezzo',
      authors: ['Sally Rooney'],
      language: 'fre',
      isbn13: '9782072990007',
      publisher: 'Gallimard',
      goodreadsId: '219999999',
      coverUrl: 'https://covers.example/intermezzo-fr.jpg',
      description: 'Deux freres.',
    } as BookDockMetadata;

    expect(filedAs(request, epub, translation)).toMatchObject({
      language: 'en',
      isbn13: '9780571370009',
      publisher: null,
      goodreadsId: null,
      coverUrl: null,
      description: null,
    });
  });

  it("files the source book's language when neither the file nor the lookup says one, and never the request's", () => {
    const request = { ...HARPMAN_REQUEST, language: 'en' };
    const ebook = { isbn13: '9781473570801', isbn10: null, authors: ['Jacqueline Harpman'], language: 'en-US' };
    const agreeing = { ...HARPMAN_LOOKUP, authors: ['Jacqueline Harpman'], isbn13: '9781473570801', isbn10: null } as BookDockMetadata;

    expect(filedAs(request, HARPMAN_TAGS, null, ebook)?.language).toBe('en');
    expect(filedAs(request, { ...HARPMAN_TAGS, language: 'und' } as BookDockMetadata, null, ebook)?.language).toBe('en');
    expect(filedAs(request, { ...HARPMAN_TAGS, language: 'fr' } as BookDockMetadata, null, ebook)?.language).toBe('fr');
    expect(filedAs(request, HARPMAN_TAGS, { ...agreeing, language: 'en-GB' } as BookDockMetadata, ebook)?.language).toBe('en-GB');
    expect(filedAs(request, HARPMAN_TAGS, null)?.language ?? null).toBeNull();
    expect(filedAs(request, { ...HARPMAN_TAGS, language: 'und' } as BookDockMetadata, null)?.language ?? null).toBeNull();
  });

  it('files a language stated as a name as its code, keeps a code as written, and never files a junk code', () => {
    const request = { ...HARPMAN_REQUEST, language: 'en' };
    const ebook = { isbn13: '9781473570801', isbn10: null, authors: ['Jacqueline Harpman'], language: 'fr' };
    expect(filedAs(request, { ...HARPMAN_TAGS, language: 'English' } as BookDockMetadata, null)?.language).toBe('en');
    expect(filedAs(request, { ...HARPMAN_TAGS, language: 'fra' } as BookDockMetadata, null)?.language).toBe('fra');
    expect(filedAs(request, { ...HARPMAN_TAGS, language: 'eee' } as BookDockMetadata, null, ebook)?.language).toBe('fr');
    expect(filedAs(request, { ...HARPMAN_TAGS, language: 'XXX' } as BookDockMetadata, null)?.language ?? null).toBeNull();
  });

  it('keeps a well-formed tag the file states as written, even one the request list does not offer', () => {
    const request = { ...HARPMAN_REQUEST, language: 'en' };
    for (const tag of ['en-US', 'pt-BR', 'fil', 'yue', 'haw', 'be']) {
      expect(filedAs(request, { ...HARPMAN_TAGS, language: tag } as BookDockMetadata, null)?.language).toBe(tag);
    }
    expect(filedAs(request, { ...HARPMAN_TAGS, language: 'English (US)' } as BookDockMetadata, null)?.language).toBe('en');
    expect(filedAs(request, { ...HARPMAN_TAGS, language: 'Belarusian' } as BookDockMetadata, null)?.language).toBe('be');
  });

  describe('a French book asked for from an English interface, with no book to be made from', () => {
    /** Typed in the search panel: the language is only the interface's, the release was picked by hand. */
    const request = {
      ...HARPMAN_REQUEST,
      title: 'Ève de ses décombres',
      authors: ['Ananda Devi'],
      isbn13: null,
      language: 'en',
      providerKey: null,
      providerId: null,
    };
    const french = {
      title: 'Ève de ses décombres',
      authors: ['Ananda Devi'],
      language: 'French',
      isbn13: '9782070448951',
      publisher: 'Gallimard',
      description: 'Port-Louis, Troumaron.',
      coverUrl: 'https://covers.example/eve.jpg',
    } as BookDockMetadata;

    it('keeps the French record the lookup found for an untagged file: its language, ISBN, cover and blurb', () => {
      expect(filedAs(request, { durationSeconds: 5 } as BookDockMetadata, french)).toMatchObject({
        language: 'fr',
        isbn13: '9782070448951',
        publisher: 'Gallimard',
        description: 'Port-Louis, Troumaron.',
        coverUrl: 'https://covers.example/eve.jpg',
      });
      expect(filedAs(request, null, null)?.language ?? null).toBeNull();
    });

    it("keeps a French record for a file tagged French, under the file's own language", () => {
      const tags = { title: 'Ève de ses décombres', authors: ['Ananda Devi'], language: 'fr' } as BookDockMetadata;

      expect(filedAs(request, tags, french)).toMatchObject({ language: 'fr', isbn13: '9782070448951', coverUrl: 'https://covers.example/eve.jpg' });
    });

    it('keeps it too for a French file asked for from the page of the English edition, and drops an English lookup for it', () => {
      const english = { isbn13: null, isbn10: null, authors: ['Ananda Devi'], language: 'en' };
      const tags = { title: 'Ève de ses décombres', authors: ['Ananda Devi'], language: 'fr' } as BookDockMetadata;
      const translation = { ...french, title: 'Eve Out of Her Ruins', language: 'English', isbn13: '9781911508267' } as BookDockMetadata;

      expect(filedAs(request, tags, french, english)).toMatchObject({ language: 'fr', isbn13: '9782070448951' });
      expect(filedAs(request, tags, translation, english)).toMatchObject({ language: 'fr', isbn13: null, coverUrl: null, description: null });
    });
  });

  it("drops a lookup naming an ISBN no edition lists whose edition conflicts, even for a request made from the book's page", () => {
    const ebook = { isbn13: '9781473570801', isbn10: null, authors: ['Jacqueline Harpman'], language: null };
    const tags = { ...HARPMAN_TAGS, isbn13: null } as BookDockMetadata;
    const abridged = {
      ...HARPMAN_LOOKUP,
      title: 'I Who Have Never Known Men (Abridged)',
      authors: ['Jacqueline Harpman'],
      abridged: true,
      coverUrl: 'https://covers.example/abridged.jpg',
    } as BookDockMetadata;

    expect(filedAs(HARPMAN_REQUEST, tags, abridged, ebook)).toMatchObject({ isbn13: null, coverUrl: null, googleBooksId: null });
    expect(filedAs(HARPMAN_REQUEST, { ...tags, isbn13: '9781945492624' } as BookDockMetadata, abridged, ebook)).toMatchObject({
      isbn13: '9781945492624',
      coverUrl: 'https://covers.example/abridged.jpg',
    });
  });
});
