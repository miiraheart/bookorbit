import {
  authorSurnames,
  compareWorkKeys,
  isbn13ToIsbn10,
  providerIdColumn,
  sameWorkTitle,
  workKeys,
  workProbe,
  workTitleKey,
} from './work-match-keys';

describe('workKeys', () => {
  it('folds every ISBN spelling to one ISBN-13 and drops invalid ones', () => {
    const keys = workKeys({ isbns: ['0-441-01359-7', '978-0-441-01359-3', '1234567890', null, ''] });
    expect([...keys.isbn13s]).toEqual(['9780441013593']);
  });

  it('keeps provider ids only for providers that have a metadata column', () => {
    const keys = workKeys({
      providerIds: [
        { provider: 'goodreads', id: ' 60811826 ' },
        { provider: 'openLibrary', id: 'OL1W' },
        { provider: 'audnexus', id: 'X' },
        { provider: 'toString', id: 'Y' },
        { provider: 'google', id: null },
      ],
    });
    expect([...keys.providerIds]).toEqual(['goodreads:60811826', 'openLibrary:OL1W']);
  });
});

describe('workTitleKey and sameWorkTitle', () => {
  it('ignores case, accents, punctuation and audiobook markers', () => {
    expect(workTitleKey('I Who Have Never Known Men (Unabridged)')).toEqual(workTitleKey('i who have never known men'));
    expect(workTitleKey('Les Misérables!')).toEqual(workTitleKey('les miserables'));
  });

  it('matches a title with a subtitle against the bare title', () => {
    expect(sameWorkTitle(workTitleKey('Dune: Deluxe Edition'), workTitleKey('Dune'))).toBe(true);
    expect(sameWorkTitle(workTitleKey('Dune'), workTitleKey('Dune: Deluxe Edition'))).toBe(true);
  });

  it('never matches two different subtitles under one head', () => {
    expect(sameWorkTitle(workTitleKey('Dune: House Atreides'), workTitleKey('Dune: House Harkonnen'))).toBe(false);
  });

  it('has no key for an empty title', () => {
    expect(workTitleKey('  ')).toBeNull();
    expect(sameWorkTitle(null, workTitleKey('Dune'))).toBe(false);
  });
});

describe('authorSurnames', () => {
  it('takes the last word, or the part before a comma, without accents', () => {
    expect([...authorSurnames(['TRN Harpman', 'Harpman, Jacqueline', 'Émile Zola'])].sort()).toEqual(['harpman', 'zola']);
  });

  it('skips imprints that sit in the author field', () => {
    expect([...authorSurnames(['GraphicAudio', 'Full Cast'])]).toEqual([]);
  });
});

describe('compareWorkKeys', () => {
  const ebook2588 = workKeys({ isbns: ['9781473570801'], title: 'I Who Have Never Known Men', authors: ['Jacqueline Harpman'] });

  it('matches on a shared ISBN first', () => {
    expect(compareWorkKeys(workKeys({ isbns: ['9781473570801'], title: 'Something else' }), ebook2588)).toBe('isbn');
  });

  it('matches on a shared provider id', () => {
    const left = workKeys({ providerIds: [{ provider: 'hardcover', id: 'i-who-have-never-known-men' }] });
    const right = workKeys({ providerIds: [{ provider: 'hardcover', id: 'i-who-have-never-known-men' }] });
    expect(compareWorkKeys(left, right)).toBe('provider');
  });

  it('does not match the same id under two different providers', () => {
    const left = workKeys({ providerIds: [{ provider: 'amazon', id: 'B0D6X53T9R' }] });
    const right = workKeys({ providerIds: [{ provider: 'audible', id: 'B0D6X53T9R' }] });
    expect(compareWorkKeys(left, right)).toBeNull();
  });

  it('matches the Harpman audiobook record by title and surname despite the wrong author and ISBN', () => {
    const audiobook6618 = workKeys({ isbns: ['9781945492624'], title: 'I Who Have Never Known Men', authors: ['TRN Harpman'] });
    expect(compareWorkKeys(audiobook6618, ebook2588)).toBe('title');
  });

  it('matches accented and unaccented spellings of title and author', () => {
    const left = workKeys({ title: 'Germinal', authors: ['Émile Zola'] });
    const right = workKeys({ title: 'GERMINAL', authors: ['Zola, Emile'] });
    expect(compareWorkKeys(left, right)).toBe('title');
  });

  it('does not match a shared title without a shared surname', () => {
    expect(compareWorkKeys(workKeys({ title: 'It', authors: ['Stephen King'] }), workKeys({ title: 'It', authors: ['Alexa Chipman'] }))).toBeNull();
  });

  it('does not match on title when either side has no author', () => {
    expect(compareWorkKeys(workKeys({ title: 'Dune' }), workKeys({ title: 'Dune', authors: ['Frank Herbert'] }))).toBeNull();
  });
});

describe('workProbe', () => {
  it('asks for both ISBN spellings, provider columns and the surnames of titled identities', () => {
    const probe = workProbe([
      workKeys({ isbns: ['9780441013593'], providerIds: [{ provider: 'google', id: 'abc' }], title: 'Dune', authors: ['Frank Herbert'] }),
      workKeys({ authors: ['Nobody Untitled'] }),
    ]);
    expect(probe.isbn13s).toEqual(['9780441013593']);
    expect(probe.isbn10s).toEqual(['0441013597']);
    expect(probe.providerIds).toEqual(new Map([['googleBooksId', ['abc']]]));
    expect(probe.surnames).toEqual(['herbert']);
  });
});

describe('isbn13ToIsbn10', () => {
  it('converts a 978 ISBN and refuses a 979 one', () => {
    expect(isbn13ToIsbn10('9780441013593')).toBe('0441013597');
    expect(isbn13ToIsbn10('9780306406157')).toBe('0306406152');
    expect(isbn13ToIsbn10('9791032305690')).toBeNull();
  });
});

describe('providerIdColumn', () => {
  it('maps known providers and nothing else', () => {
    expect(providerIdColumn('google')).toBe('googleBooksId');
    expect(providerIdColumn('constructor')).toBeNull();
  });
});
