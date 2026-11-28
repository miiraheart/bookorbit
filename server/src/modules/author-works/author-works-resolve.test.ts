import { describe, expect, it } from 'vitest';

import { authorNameVariants, matchOwnedWorks, ownedEditionIndex, sameAuthor, workIdentities } from './author-works-match';
import { pickCandidate, pickContributor } from './author-works-resolve';
import { candidate, contributor, entry, hardcoverBook, localBook } from './author-works.fixtures';

describe('author spellings', () => {
  it('treats accents and "Last, First" as the same person', () => {
    expect(sameAuthor('China Mieville', 'China Miéville')).toBe(true);
    expect(sameAuthor('Card, Orson Scott', 'Orson Scott Card')).toBe(true);
    expect(sameAuthor('Orson Scott Card', 'Orson Card')).toBe(false);
    expect(sameAuthor('', '')).toBe(false);
  });

  it('asks Hardcover for every spelling, a comma name also in reading order', () => {
    expect(authorNameVariants(['Card, Orson Scott', 'Orson Scott Card', ' '])).toEqual(['Card, Orson Scott', 'Orson Scott Card']);
    expect(authorNameVariants(['Mieville, China'])).toEqual(['Mieville, China', 'China Mieville']);
  });
});

describe('pickContributor', () => {
  it('takes the author credited under a local spelling on the owned books', () => {
    const credits = [
      contributor('China Miéville', 'Author', 84797),
      contributor('Nathalie Mège', 'Translator', 5),
      contributor('China Miéville', 'Author', 84797),
    ];
    expect(pickContributor(credits, ['China Mieville', 'Mieville, China'])).toBe(84797);
  });

  it('answers nothing for no match, or two records seen equally often', () => {
    expect(pickContributor([contributor('Keanu Reeves', 'Author', 9)], ['China Miéville'])).toBeNull();
    expect(pickContributor([contributor('Kate Brian', 'Author', 1), contributor('Kate Brian', 'Author', 2)], ['Kate Brian'])).toBeNull();
    expect(pickContributor([{ contribution: 'Author', author: null }], ['Kate Brian'])).toBeNull();
  });
});

describe('pickCandidate', () => {
  const owned = [localBook({ title: 'Private 03 - Untouchable' }), localBook({ title: 'Ambition (Private)' })];

  it('accepts the namesake whose works include a book the user owns', () => {
    const real = candidate(198585, [entry({ title: 'Untouchable' }), entry({ title: 'Ambition' })]);
    const other = candidate(153705, [entry({ title: 'A Cookbook' })]);
    expect(pickCandidate([other, real], owned)?.id).toBe(198585);
  });

  it('prefers the record matching more owned books', () => {
    const full = candidate(1, [entry({ title: 'Untouchable' }), entry({ title: 'Ambition' })]);
    const partial = candidate(2, [entry({ title: 'Untouchable' })]);
    expect(pickCandidate([partial, full], owned)?.id).toBe(1);
  });

  it('answers nothing when no record matches, or two match equally', () => {
    expect(pickCandidate([candidate(1, [entry({ title: 'A Cookbook' })])], owned)).toBeNull();
    expect(pickCandidate([candidate(1, [entry({ title: 'Untouchable' })]), candidate(2, [entry({ title: 'Untouchable' })])], owned)).toBeNull();
    expect(pickCandidate([candidate(1, [entry({ title: 'Untouchable' })])], [])).toBeNull();
  });

  it('recognises an owned translation through the record of that translation', () => {
    const work = hardcoverBook({ id: 500, title: "Ender's Game" });
    const translated = candidate(1, [{ contribution: 'Author', book: work }], {
      aliases: [{ book: { title: 'La Stratégie Ender', canonical_id: 500 } }],
    });
    expect(pickCandidate([translated], [localBook({ title: 'La stratégie Ender', language: 'fr' })])?.id).toBe(1);
  });
});

describe('matchOwnedWorks', () => {
  const works = workIdentities(
    [
      hardcoverBook({ id: 1, title: 'Perdido Street Station', slug: 'perdido-street-station', default_ebook_edition: { isbn_13: '9780330467193' } }),
      hardcoverBook({ id: 2, title: 'The Princess & The Pauper' }),
      hardcoverBook({ id: 3, title: 'October: The Story of the Russian Revolution', subtitle: 'The Story of the Russian Revolution' }),
      hardcoverBook({ id: 4, title: 'Legends II' }),
    ],
    [{ book: { title: 'Octubre', canonical_id: 3 } }, { book: { title: 'Orphan', canonical_id: 99 } }, { book: null }],
  );

  it('matches by ISBN or Hardcover slug, whatever the title', () => {
    const byIsbn = localBook({ title: 'PSS (retail)', isbn13: '9780330467193' });
    const bySlug = localBook({ title: 'Whatever', hardcoverSlug: 'perdido-street-station' });
    const { owned, unmatched } = matchOwnedWorks(works, [byIsbn, bySlug]);
    expect(owned.get(1)).toEqual([byIsbn.id, bySlug.id]);
    expect(unmatched).toEqual([]);
  });

  it('matches an owned edition Hardcover files under the work, whatever the local title', () => {
    const jake = localBook({ title: 'Looking for Jake: Stories', isbn13: '9780345486103' });
    const linked = localBook({ title: 'Lost Songs', hardcoverSlug: 'legends-2-other-record' });
    const editions = ownedEditionIndex([
      { isbn13: '9780345486103', slug: null, workId: 4, contributions: [] },
      { isbn13: null, slug: 'legends-2-other-record', workId: 4, contributions: [] },
    ]);
    expect(matchOwnedWorks(works, [jake, linked], editions).owned.get(4)).toEqual([jake.id, linked.id]);
    expect(matchOwnedWorks(works, [jake, linked]).unmatched).toEqual([jake, linked]);
  });

  it('matches titles across "&" and "and", a bare head, and a translated title', () => {
    const pauper = localBook({ title: 'The Princess and the Pauper' });
    const october = localBook({ title: 'October' });
    const octubre = localBook({ title: 'Octubre', language: 'es' });
    const { owned } = matchOwnedWorks(works, [pauper, october, octubre]);
    expect(owned.get(2)).toEqual([pauper.id]);
    expect(owned.get(3)).toEqual([october.id, octubre.id]);
  });

  it('still matches by title when the ISBN points at another work', () => {
    const mislabelled = localBook({ title: 'Legends II', isbn13: '9780330467193' });
    const { owned } = matchOwnedWorks(works, [mislabelled]);
    expect(owned.get(1)).toEqual([mislabelled.id]);
    expect(owned.get(4)).toEqual([mislabelled.id]);
  });

  it('matches a copy owned under the title of an edition in her language', () => {
    const orient = hardcoverBook({
      id: 9,
      title: 'Murder on the Orient Express',
      subtitle: 'A Hercule Poirot Mystery',
      local: [
        { title: "Le Crime de l'Orient-Express", language: { code2: 'fr' } },
        { title: null, language: { code2: 'fr' } },
      ],
    });
    const french = localBook({ title: "Le crime de l'Orient-Express", language: 'fr' });
    expect(matchOwnedWorks(workIdentities([orient], []), [french]).owned.get(9)).toEqual([french.id]);
  });

  it('never matches a near title, and reports the local books nothing answers to', () => {
    const near = localBook({ title: 'Legends 1' });
    const { owned, unmatched } = matchOwnedWorks(works, [near]);
    expect(owned.size).toBe(0);
    expect(unmatched).toEqual([near]);
  });
});
