import { describe, expect, it } from 'vitest';

import { filterAuthorWorks, isMinorWork, languageAllowed, noiseReason, ownedLanguages } from './author-works-filter';
import { contributor, entry, hardcoverBook } from './author-works.fixtures';

const ANY = new Set<string>();

describe('noiseReason', () => {
  it('keeps a novel the author wrote, alone or with one co-author', () => {
    expect(noiseReason(entry({ title: 'Perdido Street Station' }))).toBeNull();
    expect(
      noiseReason(entry({ title: 'Earth Unaware', contributions: [contributor('Aaron Johnston'), contributor('Orson Scott Card')] })),
    ).toBeNull();
    expect(noiseReason(entry({ title: 'The Scar' }, null))).toBeNull();
  });

  it('drops a book the author only introduced, edited or illustrated', () => {
    for (const role of ['Introduction', 'Editor', 'Contributor', 'Artist', 'Afterword', 'Series Creator', 'Translator']) {
      expect(noiseReason(entry({}, role))).toBe('not_main_contributor');
    }
  });

  it('drops a translated edition filed as its own book', () => {
    const translated = entry({
      title: 'Perdido Street Station: Tome 1',
      contributions: [contributor('China Miéville'), contributor('Nathalie Mège', 'Translator')],
    });
    expect(noiseReason(translated)).toBe('translation');
  });

  it('drops an anthology: an editor, or four authors and more', () => {
    const edited = entry({ contributions: [contributor('John Pelan', 'Editor'), contributor('China Miéville')] });
    const crowded = entry({ contributions: ['A', 'B', 'C', 'China Miéville'].map((name) => contributor(name)) });
    const narrated = entry({ contributions: [contributor('China Miéville'), ...['A', 'B', 'C'].map((name) => contributor(name, 'Narrator'))] });
    expect(noiseReason(edited)).toBe('anthology');
    expect(noiseReason(crowded)).toBe('anthology');
    expect(noiseReason(narrated)).toBeNull();
  });

  it('drops box sets, omnibuses, summaries, dramatisations, samplers and single comic issues by title', () => {
    for (const title of [
      'Enders Game Boxed Set',
      'The Ender Quartet Box Set',
      'Bas-Lag Omnibus',
      'Ender Saga Books 1-3',
      'The Homecoming Trilogy',
      'Summary of Embassytown',
      "Ender's Game Alive: The Full Cast Audioplay",
      'All Good Things Come to an End: Free Teen eSampler Sampler',
      'Invitation Only: Library Edition',
      'Dial H #0',
      'The Ender Quintet',
      'Seventh Son and Red Prophet: The First Two Volumes of The Tales of Alvin Maker',
      'Shadows in Flight, enhanced edition',
    ]) {
      expect(noiseReason(entry({ title })), title).toBe('title_noise');
    }
  });

  it('drops a contribution whose book is gone', () => {
    expect(noiseReason({ contribution: 'Author', book: null })).toBe('no_book');
  });
});

describe('languageAllowed', () => {
  it('keeps a work with an edition in a language the user reads the author in', () => {
    const work = hardcoverBook({ languages: [{ language: { code2: 'en' } }, { language: { code2: 'fr' } }, { language: null }] });
    expect(languageAllowed(work, new Set(['fr']))).toBe(true);
    expect(languageAllowed(work, new Set(['de']))).toBe(false);
  });

  it('keeps a work of unknown language, and everything when the owned books say nothing', () => {
    expect(languageAllowed(hardcoverBook({ languages: [{ language: null }] }), new Set(['fr']))).toBe(true);
    expect(languageAllowed(hardcoverBook({ languages: [{ language: { code2: 'pt' } }] }), ANY)).toBe(true);
  });

  it('reads owned languages through the placeholders libraries carry', () => {
    expect([...ownedLanguages(['eee', 'UND', 'en-US', 'English', null, 'fr'])].sort()).toEqual(['en', 'fr']);
  });
});

describe('filterAuthorWorks', () => {
  it('lists each work once, most read first, and says why the rest went', () => {
    const { kept, dropped } = filterAuthorWorks(
      [
        entry({ title: 'Rei Rato', users_count: 1, languages: [{ language: { code2: 'pt' } }] }),
        entry({ title: 'Megan Meade', slug: 'megan-2', users_count: 3 }),
        entry({ title: 'King Rat', users_count: 188 }),
        entry({ title: 'Megan Meade', slug: 'megan-1', users_count: 38 }),
        entry({ title: 'Empire: The Empire Duet, Part 1', users_count: 2 }),
        entry({ title: 'Empire', users_count: 117 }),
        entry({ title: 'Red Planets', users_count: 13 }, 'Editor'),
      ],
      new Set(['en']),
    );

    expect(kept.map((book) => (book.slug.startsWith('megan') ? book.slug : book.title))).toEqual(['King Rat', 'Empire', 'megan-1']);
    expect(dropped.map((drop) => [drop.title, drop.reason])).toEqual([
      ['Red Planets', 'not_main_contributor'],
      ['Megan Meade', 'duplicate_title'],
      ['Empire: The Empire Duet, Part 1', 'duplicate_title'],
      ['Rei Rato', 'language'],
    ]);
  });

  it('keeps two different books that share only a series head', () => {
    const { kept } = filterAuthorWorks(
      [
        entry({ title: 'Last Christmas: A Private Christmas', users_count: 10 }),
        entry({ title: 'Last Christmas: The Private Prequel', users_count: 3 }),
      ],
      ANY,
    );
    expect(kept).toHaveLength(2);
  });

  it('counts a book returned on both pages once', () => {
    const twice = entry({ title: 'Kraken' });
    expect(filterAuthorWorks([twice, twice], ANY).kept).toHaveLength(1);
  });
});

describe('isMinorWork', () => {
  it('hides works under ten readers, or under 0.2% of the most read one when that is more', () => {
    expect(isMinorWork(9, 77)).toBe(true);
    expect(isMinorWork(10, 77)).toBe(false);
    expect(isMinorWork(17, 8900)).toBe(true);
    expect(isMinorWork(18, 8900)).toBe(false);
    expect(isMinorWork(0, 0)).toBe(true);
  });
});
