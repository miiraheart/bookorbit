import {
  authorSurnames,
  compareWorkKeys,
  editionAgreement,
  fileEditionKey,
  isbn13ToIsbn10,
  mergeWorkKeys,
  providerIdColumn,
  setVolumes,
  sameTitleHeadAndAuthor,
  sameTitleWithoutAuthor,
  sameWorkTitle,
  sharesAuthorName,
  titleProbePattern,
  titleVolumes,
  workAgreement,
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
    expect([...keys.providerIds]).toEqual(['goodreads:60811826']);
    expect([...keys.workIds]).toEqual(['openLibrary:OL1W']);
  });

  it('files edition ids apart from the work ids that translations and editions share', () => {
    const keys = workKeys({
      providerIds: [
        { provider: 'hardcover', id: 'dune' },
        { provider: 'openLibrary', id: 'OL893415W' },
        { provider: 'ranobedb', id: '12' },
        { provider: 'google', id: 'B1hSG45JCX4C' },
        { provider: 'amazon', id: 'B00B7NPRY8' },
        { provider: 'audible', id: 'B002V1OF70' },
      ],
    });
    expect([...keys.workIds]).toEqual(['hardcover:dune', 'openLibrary:OL893415W', 'ranobedb:12']);
    expect([...keys.providerIds]).toEqual(['google:B1hSG45JCX4C', 'amazon:B00B7NPRY8', 'audible:B002V1OF70']);
  });

  it('reads the language in any spelling and treats placeholders as unknown', () => {
    expect([...workKeys({ language: 'French' }).languages]).toEqual(['fr']);
    expect([...workKeys({ language: 'en-US' }).languages]).toEqual(['en']);
    expect([...workKeys({ language: 'und' }).languages]).toEqual([]);
    expect([...workKeys({ language: 'eee' }).languages]).toEqual([]);
  });

  it.each(['eee', 'und', 'zxx', 'mul', 'mis', 'xxx', 'xx', 'qq', '', '   ', '123', 'not a language'])(
    'says nothing about the language for %j',
    (junk) => {
      expect([...workKeys({ language: junk }).languages]).toEqual([]);
    },
  );

  const languageOf = (language: string | null) => workKeys({ title: 'Dune', language });
  const ENGLISH = ['en', 'EN', 'En', 'english', 'English', 'eng', 'en-US', 'en-us', 'EN-US', 'en-GB', 'EN-GB', 'en-CA'];
  const FRENCH = ['fr', 'FR', 'French', 'french', 'fra', 'fre', 'fr-FR'];
  const UNKNOWN = ['eee', 'und', 'UND', 'XXX', '??', '', null];

  it('reads every spelling of English the shelf holds as the same language, and French against any of them as a conflict', () => {
    for (const left of ENGLISH) {
      for (const right of ENGLISH) expect(workAgreement(languageOf(left), languageOf(right)).language, `${left} ${right}`).toBe('same');
      for (const french of FRENCH) expect(workAgreement(languageOf(french), languageOf(left)).language, `${french} ${left}`).toBe('conflict');
    }
    for (const french of FRENCH) expect(workAgreement(languageOf(french), languageOf('French')).language, french).toBe('same');
  });

  it('reads eee, und, an empty or a missing language as nobody saying, beside any other', () => {
    for (const unknown of UNKNOWN) {
      for (const other of [...ENGLISH, ...FRENCH, ...UNKNOWN]) {
        expect(workAgreement(languageOf(unknown), languageOf(other)).language, `${unknown} ${other}`).toBe('unknown');
        expect(workAgreement(languageOf(other), languageOf(unknown)).language, `${other} ${unknown}`).toBe('unknown');
      }
    }
  });
});

describe('fileEditionKey', () => {
  const release = 'Haruki Murakami - After The Quake (read by Rupert Degas) [mp3]';

  it('reads a single file whose tags name a part as that part', () => {
    expect(fileEditionKey({ title: 'After The Quake - Part 01' }, release)).toEqual({ volumes: '1', flags: '' });
    expect(fileEditionKey({ title: 'After the Quake, Part 1 of 2' }, release)).toEqual({ volumes: '1', flags: 'part_of' });
    expect(fileEditionKey({ title: 'After the Quake, Book 2' }, release, 1)).toEqual({ volumes: '2', flags: '' });
  });

  it("takes the first track's own number in a set of files for no volume, but keeps what the set itself says", () => {
    expect(fileEditionKey({ title: 'After The Quake - Part 01' }, release, 4)).toBeNull();
    expect(fileEditionKey({ title: 'After The Quake - Part 1 of 4' }, release, 4)).toBeNull();
    expect(fileEditionKey({ title: 'After the Quake, Part 2' }, release, 4)).toEqual({ volumes: '2', flags: '' });
    expect(fileEditionKey({ title: 'After The Quake - Part 01', abridged: true }, release, 4)).toEqual({ volumes: '', flags: 'abridged' });
    expect(fileEditionKey({ title: 'After The Quake - Part 01' }, 'Haruki Murakami - After The Quake Part 1 of 2 [mp3]', 4)).toEqual({
      volumes: '',
      flags: 'part_of',
    });
    expect(fileEditionKey({ title: 'After The Quake - Part 01' }, 'After the Quake Omnibus [mp3]', 4)).toEqual({ volumes: '', flags: 'omnibus' });
  });

  it('drops only a lone 1, and only from a set', () => {
    expect(setVolumes('1', 4)).toBe('');
    expect(setVolumes('1', 1)).toBe('1');
    expect(setVolumes('1 2', 4)).toBe('1 2');
    expect(setVolumes('3', 17)).toBe('3');
  });
});

describe('titleVolumes', () => {
  it('reads digits, number words, roman numerals and ordinals around a volume marker', () => {
    expect(titleVolumes('Saga (Volume 1)')).toBe('1');
    expect(titleVolumes('Words of Radiance (Part One)')).toBe('1');
    expect(titleVolumes('Words of Radiance, Part Two')).toBe('2');
    expect(titleVolumes('Les Rois maudits, Tome III')).toBe('3');
    expect(titleVolumes('The Wheel, Book II')).toBe('2');
    expect(titleVolumes('Les Misérables, Première partie')).toBe('1');
    expect(titleVolumes('Words of Radiance (Part 1 of 2)')).toBe('1 2');
    expect(titleVolumes('The Expanse: Books 1-3')).toBe('1 3');
  });

  it('does not read a lone I or a series label as a volume', () => {
    expect(titleVolumes('I, Robot')).toBe('');
    expect(titleVolumes('I Who Have Never Known Men')).toBe('');
    expect(titleVolumes('Dune (Dune Chronicles, #1)')).toBe('');
    expect(titleVolumes("Assassin's Apprentice (The Farseer Trilogy, Book 1)")).toBe('');
    expect(titleVolumes('Mistborn Book 1 - The Final Empire')).toBe('');
    expect(titleVolumes('The Final Empire: Mistborn, Book 1')).toBe('');
    expect(titleVolumes('Words of Radiance, Part Two')).toBe('2');
  });

  it('reads a bracketed series name with its number as a label, but a bare bracketed volume as a volume', () => {
    expect(titleVolumes('The Final Empire (Mistborn Book 1)')).toBe('');
    expect(titleVolumes('Words of Radiance (The Stormlight Archive, #2)')).toBe('');
    expect(titleVolumes('The Eye of the World (Book One of the Wheel of Time)')).toBe('');
    expect(titleVolumes('Saga (Volume 1)')).toBe('1');
    expect(titleVolumes('Words of Radiance (Part One)')).toBe('1');
    expect(titleVolumes('Saga Volume 2 (Saga Book 2)')).toBe('2');
  });
});

describe('workTitleKey and sameWorkTitle', () => {
  it('ignores case, accents, punctuation and audiobook markers', () => {
    expect(workTitleKey('I Who Have Never Known Men (Unabridged)')).toEqual(workTitleKey('i who have never known men'));
    expect(workTitleKey('Les Misérables!')).toEqual(workTitleKey('les miserables'));
  });

  it('lets the loose title check behind the import hold match a subtitle head against the bare title', () => {
    expect(sameWorkTitle(workTitleKey('Dune: Deluxe Edition'), workTitleKey('Dune'))).toBe(true);
    expect(sameWorkTitle(workTitleKey('Dune'), workTitleKey('Dune: Deluxe Edition'))).toBe(true);
  });

  it('reads a subtitle column as part of the title', () => {
    expect(workTitleKey('Dune', 'House Atreides')).toEqual(workTitleKey('Dune: House Atreides'));
  });

  it('never matches two different subtitles under one head', () => {
    expect(sameWorkTitle(workTitleKey('Dune: House Atreides'), workTitleKey('Dune: House Harkonnen'))).toBe(false);
  });

  it('drops a subtitle that only says what kind of book it is', () => {
    expect(workTitleKey('Circe: A Novel')).toEqual(workTitleKey('Circe'));
    expect(workTitleKey('Circe', 'A Novel')).toEqual(workTitleKey('Circe'));
    expect(workTitleKey("L'Étranger : roman")).toEqual(workTitleKey("L'Étranger"));
    expect(workTitleKey('Educated: A Memoir')).toEqual(workTitleKey('Educated'));
    expect(workTitleKey('Dune: House Atreides')).not.toEqual(workTitleKey('Dune'));
    expect(workTitleKey('The Novel: A Life')).not.toEqual(workTitleKey('The Novel'));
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

describe('sharesAuthorName', () => {
  it('shares an author only by a whole name, in either order, never by a surname alone', () => {
    expect(sharesAuthorName(['Frank Herbert'], ['Herbert, Frank'])).toBe(true);
    expect(sharesAuthorName(['Yuval Noah Harari'], ['Yuval Noah Harari', 'David Vandermeulen'])).toBe(true);
    expect(sharesAuthorName(['Frank Herbert'], ['Brian Herbert', 'Kevin J. Anderson'])).toBe(false);
    expect(sharesAuthorName([], ['Frank Herbert'])).toBe(false);
  });

  it('shares a name that only leaves out an initial, never one left with a surname alone', () => {
    expect(sharesAuthorName(['Ursula K. Le Guin'], ['Ursula Le Guin'])).toBe(true);
    expect(sharesAuthorName(['Le Guin, Ursula'], ['Ursula K. Le Guin'])).toBe(true);
    expect(sharesAuthorName(['Frank Herbert'], ['F. Herbert'])).toBe(false);
    expect(sharesAuthorName(['K. Herbert'], ['Herbert'])).toBe(false);
    expect(sharesAuthorName(['Ursula K. Le Guin'], ['Ursula Q. Le Guin'])).toBe(false);
    expect(sharesAuthorName(['Kevin J. Anderson'], ['Brian Herbert'])).toBe(false);
  });
});

describe('compareWorkKeys', () => {
  const ebook2588 = workKeys({ isbns: ['9781473570801'], title: 'I Who Have Never Known Men', authors: ['Jacqueline Harpman'] });

  it('matches on a shared ISBN first', () => {
    expect(compareWorkKeys(workKeys({ isbns: ['9781473570801'], title: 'Something else' }), ebook2588)).toBe('isbn');
  });

  it('matches on a shared edition id, and on a shared work id as a weaker reason', () => {
    const goodreads = workKeys({ providerIds: [{ provider: 'goodreads', id: '60811826' }] });
    expect(compareWorkKeys(goodreads, workKeys({ providerIds: [{ provider: 'goodreads', id: '60811826' }] }))).toBe('provider');
    const hardcover = workKeys({ providerIds: [{ provider: 'hardcover', id: 'i-who-have-never-known-men' }] });
    expect(compareWorkKeys(hardcover, workKeys({ providerIds: [{ provider: 'hardcover', id: 'i-who-have-never-known-men' }] }))).toBe('work');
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

  it('does not match Dune against Dune: House Atreides, whatever the shared surname', () => {
    const frank = workKeys({ title: 'Dune', authors: ['Frank Herbert'], language: 'en' });
    expect(
      compareWorkKeys(frank, workKeys({ title: 'Dune: House Atreides', authors: ['Brian Herbert', 'Kevin J. Anderson'], language: 'en' })),
    ).toBeNull();
    expect(compareWorkKeys(frank, workKeys({ title: 'Dune', subtitle: 'House Atreides', authors: ['Brian Herbert'], language: 'en' }))).toBeNull();
  });

  it('recalls a title against the same title stored with a subtitle only beside a whole author name in common', () => {
    const typed = workKeys({ title: 'Because We Are Bad', authors: ['Lily Bailey'] });
    const stored = workKeys({ title: 'Because We Are Bad', subtitle: 'OCD and a Girl Lost in Thought', authors: ['Lily Bailey'] });
    expect(compareWorkKeys(typed, stored)).toBeNull();
    expect(sameTitleHeadAndAuthor(typed, ['Lily Bailey'], stored, ['Lily Bailey'])).toBe(true);
    expect(sameTitleHeadAndAuthor(stored, ['Lily Bailey'], typed, ['Bailey, Lily'])).toBe(true);
    const frank = workKeys({ title: 'Dune', authors: ['Frank Herbert'], language: 'en' });
    const atreides = workKeys({ title: 'Dune: House Atreides', authors: ['Brian Herbert'], language: 'en' });
    expect(sameTitleHeadAndAuthor(frank, ['Frank Herbert'], atreides, ['Brian Herbert', 'Kevin J. Anderson'])).toBe(false);
    const french = workKeys({ title: 'Because We Are Bad', subtitle: 'OCD and a Girl Lost in Thought', authors: ['Lily Bailey'], language: 'fr' });
    expect(
      sameTitleHeadAndAuthor(workKeys({ title: 'Because We Are Bad', authors: ['Lily Bailey'], language: 'en' }), ['Lily Bailey'], french, [
        'Lily Bailey',
      ]),
    ).toBe(false);
  });

  it('recalls a title typed with no author by title alone, its head or whole, unless the editions differ', () => {
    const typed = workKeys({ title: 'Because We Are Bad' });
    const stored = workKeys({ title: 'Because We Are Bad', subtitle: 'OCD and a Girl Lost in Thought', authors: ['Lily Bailey'] });
    expect(sameTitleWithoutAuthor(typed, stored)).toBe(true);
    expect(sameTitleWithoutAuthor(workKeys({ title: 'Because We Are Bad: Another Subtitle' }), stored)).toBe(false);
    expect(sameTitleWithoutAuthor(workKeys({ title: 'Because We Are Bad', authors: ['Lily Bailey'] }), stored)).toBe(false);
    expect(sameTitleWithoutAuthor(workKeys({ title: 'Words of Radiance (Part One)' }), workKeys({ title: 'Words of Radiance (Part Two)' }))).toBe(
      false,
    );
  });

  it('probes a typed title by the words before its subtitle, whatever their punctuation, when one is long enough', () => {
    expect(titleProbePattern('Because We Are Bad: OCD and a Girl Lost in Thought')).toBe('Because%We%Are%Bad%');
    expect(titleProbePattern("Don't Look Back")).toBe('Don%t%Look%Back%');
    expect(titleProbePattern("L'Étranger")).toBe('L%Étranger%');
    expect(titleProbePattern('It')).toBeNull();
    expect(titleProbePattern('100% _sure_')).toBe('100%sure%');
    expect(titleProbePattern(null)).toBeNull();
  });

  it('does not match an abridged edition against an unabridged one', () => {
    const unabridged = workKeys({ title: 'Dune (Unabridged)', authors: ['Frank Herbert'], language: 'en' });
    expect(compareWorkKeys(unabridged, workKeys({ title: 'Dune (Abridged)', authors: ['Frank Herbert'], language: 'en' }))).toBeNull();
    expect(compareWorkKeys(unabridged, workKeys({ title: 'Dune', abridged: true, authors: ['Frank Herbert'], language: 'en' }))).toBeNull();
    expect(compareWorkKeys(unabridged, workKeys({ title: 'Dune', authors: ['Frank Herbert'], language: 'en' }))).toBe('title');
  });

  it.each(['Dune (Non abrégé)', 'Dune (Version intégrale)', 'Dune (Non-Abridged)', 'Dune (Unabridged)'])(
    'reads %s as whole, not abridged',
    (title) => {
      const whole = workKeys({ title, authors: ['Frank Herbert'], language: 'fr' });
      expect(compareWorkKeys(whole, workKeys({ title: 'Dune', authors: ['Frank Herbert'], language: 'fr' }))).toBe('title');
      expect(compareWorkKeys(whole, workKeys({ title: 'Dune (Abrégé)', authors: ['Frank Herbert'], language: 'fr' }))).toBeNull();
    },
  );

  it('matches "Title: A Novel" against the bare title, and series brackets against the plain title', () => {
    const author = ['Madeline Miller'];
    expect(compareWorkKeys(workKeys({ title: 'Circe: A Novel', authors: author }), workKeys({ title: 'Circe', authors: author }))).toBe('title');
    const sanderson = ['Brandon Sanderson'];
    expect(
      compareWorkKeys(
        workKeys({ title: 'The Final Empire (Mistborn Book 1)', authors: sanderson }),
        workKeys({ title: 'The Final Empire', authors: sanderson }),
      ),
    ).toBe('title');
  });

  it('does not match two volumes or two parts of one title', () => {
    const saga1 = workKeys({ title: 'Saga (Volume 1)', authors: ['Brian K. Vaughan'] });
    expect(compareWorkKeys(saga1, workKeys({ title: 'Saga (Volume 2)', authors: ['Brian K. Vaughan'] }))).toBeNull();
    const partOne = workKeys({ title: 'Words of Radiance (Part One)', authors: ['Brandon Sanderson'] });
    expect(compareWorkKeys(partOne, workKeys({ title: 'Words of Radiance (Part Two)', authors: ['Brandon Sanderson'] }))).toBeNull();
    expect(compareWorkKeys(partOne, workKeys({ title: 'Words of Radiance', authors: ['Brandon Sanderson'] }))).toBeNull();
    expect(
      compareWorkKeys(
        workKeys({ title: 'Les Rois maudits (Tome II)', authors: ['Maurice Druon'] }),
        workKeys({ title: 'Les Rois maudits (Tome III)', authors: ['Maurice Druon'] }),
      ),
    ).toBeNull();
  });

  it('does not match an omnibus against one of its volumes', () => {
    const tolkien = ['J. R. R. Tolkien'];
    const omnibus = workKeys({ title: 'The Lord of the Rings', authors: tolkien, language: 'en' });
    expect(compareWorkKeys(omnibus, workKeys({ title: 'The Fellowship of the Ring', authors: tolkien, language: 'en' }))).toBeNull();
    expect(
      compareWorkKeys(omnibus, workKeys({ title: 'The Lord of the Rings: The Fellowship of the Ring', authors: tolkien, language: 'en' })),
    ).toBeNull();
    const boxSet = workKeys({ title: 'The Lord of the Rings (Box Set)', authors: tolkien, language: 'en' });
    expect(compareWorkKeys(boxSet, omnibus)).toBeNull();
  });

  it('does not match the same title in two stated languages, and matches it when one is unknown', () => {
    const english = workKeys({ title: 'Dune', authors: ['Frank Herbert'], language: 'en' });
    expect(compareWorkKeys(english, workKeys({ title: 'Dune', authors: ['Frank Herbert'], language: 'fre' }))).toBeNull();
    expect(compareWorkKeys(english, workKeys({ title: 'Dune', authors: ['Frank Herbert'] }))).toBe('title');
  });

  it('does not match on title when either side has no author', () => {
    expect(compareWorkKeys(workKeys({ title: 'Dune' }), workKeys({ title: 'Dune', authors: ['Frank Herbert'] }))).toBeNull();
  });
});

describe('editionAgreement', () => {
  it('is same only with one stated language and alike editions', () => {
    const english = workKeys({ isbns: ['9780441013593'], title: 'Dune', language: 'en' });
    expect(editionAgreement(english, workKeys({ isbns: ['9780441013593'], title: 'Dune (Unabridged)', language: 'eng' }))).toBe('same');
    expect(editionAgreement(english, workKeys({ isbns: ['9780441013593'], title: 'Dune' }))).toBe('unknown');
    expect(editionAgreement(english, workKeys({ isbns: ['9780441013593'], title: 'Dune', language: 'fr' }))).toBe('conflict');
    expect(editionAgreement(english, workKeys({ isbns: ['9780441013593'], title: 'Dune (Abridged)', language: 'en' }))).toBe('conflict');
  });

  it('holds every volume and edition flag a merged identity states, so an abridged import of a plain request reads as abridged', () => {
    const merged = mergeWorkKeys(workKeys({ title: 'Dune', language: 'en' }), workKeys({ title: 'Dune (Abridged)', language: 'en' }));
    expect(editionAgreement(merged, workKeys({ title: 'Dune', language: 'en' }))).toBe('conflict');
    const part = mergeWorkKeys(workKeys({ title: 'Dune', language: 'en' }), workKeys({ title: 'Dune (Part 1 of 2)', language: 'en' }));
    expect(editionAgreement(part, workKeys({ title: 'Dune', language: 'en' }))).toBe('conflict');
    const same = mergeWorkKeys(workKeys({ title: 'Saga, Volume 2', language: 'en' }), workKeys({ title: 'Saga (Volume 2)', language: 'en' }));
    expect(editionAgreement(same, workKeys({ title: 'Saga, Vol. 2', language: 'en' }))).toBe('same');
  });

  it('holds every language a merged identity states, so a French request from an English book agrees with neither', () => {
    const merged = mergeWorkKeys(workKeys({ title: 'Dune', language: 'fr' }), workKeys({ title: 'Dune', language: 'en' }));
    expect(editionAgreement(merged, workKeys({ title: 'Dune', language: 'en' }))).toBe('conflict');
    expect(editionAgreement(merged, workKeys({ title: 'Dune', language: 'fr' }))).toBe('conflict');
  });
});

describe('workAgreement', () => {
  it('tells an unsaid language or edition apart from a conflicting one', () => {
    const dune = workKeys({ title: 'Dune', language: 'en' });
    expect(workAgreement(dune, workKeys({ title: 'Dune', language: 'eee' }))).toEqual({ language: 'unknown', edition: 'same' });
    expect(workAgreement(dune, workKeys({ title: 'Dune', language: 'fr' }))).toEqual({ language: 'conflict', edition: 'same' });
    expect(workAgreement(dune, workKeys({ title: 'Dune (Abridged)', language: 'en' }))).toEqual({ language: 'same', edition: 'unknown' });
    expect(workAgreement(workKeys({ title: 'Dune (Unabridged)' }), workKeys({ title: 'Dune (Abridged)' })).edition).toBe('conflict');
    expect(workAgreement(dune, workKeys({ title: 'Dune (Part One)' })).edition).toBe('unknown');
    expect(workAgreement(workKeys({ title: 'Dune (Part One)' }), workKeys({ title: 'Dune (Part Two)' })).edition).toBe('conflict');
    expect(workAgreement(workKeys({ title: 'Catch-22' }), workKeys({ title: 'Catch-22: 50th Anniversary Edition' })).edition).toBe('unknown');
    expect(workAgreement(dune, workKeys({ isbns: ['9780441013593'], language: 'en' }))).toEqual({ language: 'same', edition: 'same' });
  });
});

describe('workProbe', () => {
  it('asks for both ISBN spellings, provider columns and the surnames of titled identities', () => {
    const probe = workProbe([
      workKeys({
        isbns: ['9780441013593'],
        providerIds: [
          { provider: 'google', id: 'abc' },
          { provider: 'hardcover', id: 'dune' },
        ],
        title: 'Dune',
        authors: ['Frank Herbert'],
      }),
      workKeys({ authors: ['Nobody Untitled'] }),
    ]);
    expect(probe.isbn13s).toEqual(['9780441013593']);
    expect(probe.isbn10s).toEqual(['0441013597']);
    expect(probe.providerIds).toEqual(
      new Map([
        ['googleBooksId', ['abc']],
        ['hardcoverId', ['dune']],
      ]),
    );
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
