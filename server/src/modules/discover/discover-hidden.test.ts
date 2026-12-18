import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import type { DiscoverShelfKey } from '@bookorbit/types';

import { discoverEntry } from './discover.fixtures';
import { authorKey, hiddenBy, withoutHidden } from './discover-hidden';
import { normalizePreferences, validatePreferences } from './discover-limits';
import { EMPTY_HISTORY } from './discover-rankings';
import type { ShelfInput } from './discover-shelf-input';
import { buildShelves } from './discover-shelves';
import { buildTaste } from './discover-taste';
import type { StoredDiscoverEntry, StoredDiscoverItem } from './discover.repository';

const AT = '2026-12-11T17:00:00.000Z';

function chart(count: number, extra: (id: number) => Partial<StoredDiscoverItem> = () => ({})): StoredDiscoverEntry[] {
  return [...Array(count).keys()].map((index) =>
    discoverEntry(
      { id: index + 1, title: `Book ${index + 1}`, authors: ['Ann Author'], ...extra(index + 1) },
      { feedKey: 'gr:chart:all:week', shelf: 'chart', tab: 'all', rank: index + 1 },
    ),
  );
}

function input(entries: StoredDiscoverEntry[]): ShelfInput {
  return {
    tab: 'all',
    lang: 'all',
    today: '2026-12-11',
    topTabs: [],
    entries,
    items: new Map(entries.map((entry) => [entry.item.id, entry.item])),
    history: EMPTY_HISTORY,
    lists: [],
    taste: buildTaste(null, [], new Map()),
  };
}

const shelf = (entries: StoredDiscoverEntry[], key: DiscoverShelfKey) => buildShelves(input(entries)).find((candidate) => candidate.key === key)!;

describe('Hidden books and authors', () => {
  it('hides a book by its key and an author by name, whatever the case, accents or punctuation', () => {
    const hidden = hiddenBy({
      hiddenBooks: [{ key: '1003', label: 'Book 3', hiddenAt: AT }],
      hiddenAuthors: [{ key: authorKey('Rebecca Yarros'), label: 'Rebecca Yarros', hiddenAt: AT }],
    });
    const item = (goodreadsId: string, authors: string[]) => ({ goodreadsId, authors }) as StoredDiscoverItem;
    expect(hidden(item('1003', ['Someone']))).toBe(true);
    expect(hidden(item('1004', ['RÉBECCA  yarros.']))).toBe(true);
    expect(hidden(item('1004', ['Someone', 'Rebecca Yarros']))).toBe(true);
    expect(hidden(item('1004', ['Rebecca Ross']))).toBe(false);
  });

  it('keeps a top 10 at ten books, numbered again, when one of them is hidden', () => {
    const entries = chart(12);
    const filtered = withoutHidden(
      input(entries),
      hiddenBy({ hiddenBooks: [{ key: entries[2].item.goodreadsId, label: 'Book 3', hiddenAt: AT }], hiddenAuthors: [] }),
    );
    const week = buildShelves(filtered).find((candidate) => candidate.key === 'top-week')!;
    expect(week.picks.slice(0, 10).map((p) => [p.item.id, p.rank])).toEqual([
      [1, 1],
      [2, 2],
      [4, 3],
      [5, 4],
      [6, 5],
      [7, 6],
      [8, 7],
      [9, 8],
      [10, 9],
      [11, 10],
    ]);
    expect(shelf(entries, 'top-week').picks.map((p) => p.item.id)).toContain(3);
  });

  it("leaves a hidden author's books out of every shelf, prizes included", () => {
    const entries = [
      ...chart(4, (id) => (id === 2 ? { authors: ['Hidden Writer'] } : {})),
      discoverEntry(
        { id: 9, title: 'Prize Book', authors: ['Hidden Writer'] },
        { feedKey: 'gr:award:booker', shelf: 'award', tab: 'all', rank: 1, awardName: 'Booker Prize', awardYear: 2026, awardRole: 'winner' },
      ),
    ];
    const filtered = withoutHidden(
      input(entries),
      hiddenBy({ hiddenBooks: [], hiddenAuthors: [{ key: authorKey('Hidden Writer'), label: 'Hidden Writer', hiddenAt: AT }] }),
    );
    const shown = buildShelves(filtered).flatMap((s) => [...s.picks, ...s.columns.flatMap((c) => c.picks)].map((p) => p.item.id));
    expect(shown).not.toContain(2);
    expect(shown).not.toContain(9);
    expect(shown).toContain(1);
  });
});

describe('Hidden authors in any script', () => {
  const item = (authors: string[]) => ({ goodreadsId: '1', authors }) as StoredDiscoverItem;

  it('keys an author in any script by their own letters, never by an empty key', () => {
    for (const name of ['Харуки Мураками', '村上春樹', 'Νίκος Καζαντζάκης', 'نجيب محفوظ', 'Jo Nesbø', 'Stanisław Lem']) {
      expect(authorKey(name).length).toBeGreaterThan(0);
    }
    expect(authorKey('ХАРУКИ  Мураками!')).toBe(authorKey('Харуки Мураками'));
    expect(authorKey('RÉBECCA  yarros.')).toBe('rebecca yarros');
  });

  it('hides only the author she hid, not every author written in another script', () => {
    const hidden = hiddenBy({ hiddenBooks: [], hiddenAuthors: [{ key: authorKey('Харуки Мураками'), label: 'Харуки Мураками', hiddenAt: AT }] });
    expect(hidden(item(['Харуки Мураками']))).toBe(true);
    expect(hidden(item(['Лев Толстой']))).toBe(false);
    expect(hidden(item(['村上春樹']))).toBe(false);
    const nesbo = hiddenBy({ hiddenBooks: [], hiddenAuthors: [{ key: authorKey('Jo Nesbø'), label: 'Jo Nesbø', hiddenAt: AT }] });
    expect(nesbo(item(['Jo Nesbø']))).toBe(true);
    expect(nesbo(item(['Jo Nesb']))).toBe(false);
  });

  it('keeps the marks that make a different name outside Latin and Greek, and still ignores accents', () => {
    for (const [one, other] of [
      ['कमला दास', 'कमल दास'],
      ['অমীর', 'অমর'],
      ['よしもとばなな', 'よしもとはなな'],
      ['ジョン', 'ション'],
      ['Йосиф', 'Иосиф'],
    ]) {
      expect(authorKey(one)).not.toBe(authorKey(other));
    }
    expect(authorKey('Νίκος Καζαντζάκης')).toBe(authorKey('ΝΙΚΟΣ καζαντζακης'));
    expect(authorKey('Émile Zola')).toBe('emile zola');
    expect(hiddenBy({ hiddenBooks: [], hiddenAuthors: [{ key: authorKey('कमला दास'), label: 'कमला दास', hiddenAt: AT }] })(item(['कमल दास']))).toBe(
      false,
    );
  });

  it('keys a stored author again from its name when read, so an empty or old key starts working', () => {
    const read = normalizePreferences({
      hiddenAuthors: [
        { key: '', label: '村上春樹', hiddenAt: AT },
        { key: 'jo nesb', label: 'Jo Nesbø', hiddenAt: AT },
        { key: 'rebecca yarros', label: 'Rebecca Yarros', hiddenAt: AT },
      ],
    });
    expect(read.hiddenAuthors).toEqual([
      { key: authorKey('村上春樹'), label: '村上春樹', hiddenAt: AT },
      { key: authorKey('Jo Nesbø'), label: 'Jo Nesbø', hiddenAt: AT },
      { key: 'rebecca yarros', label: 'Rebecca Yarros', hiddenAt: AT },
    ]);
    expect(read.hiddenAuthors.every((entry) => entry.key.length > 0)).toBe(true);
    expect(hiddenBy(read)(item(['村上春樹']))).toBe(true);
  });
});

describe('Saving hidden books and authors', () => {
  const stored = normalizePreferences({
    order: ['top-week'],
    hidden: ['for-you'],
    hiddenBooks: [{ key: '1', label: 'One', hiddenAt: AT }],
    hiddenAuthors: [],
  });

  it('keeps what a save leaves out, so the Customize panel never drops her hidden books', () => {
    const saved = validatePreferences({ order: stored.order, hidden: [] }, stored);
    expect(saved.hiddenBooks).toEqual([{ key: '1', label: 'One', hiddenAt: AT }]);
    expect(saved.hidden).toEqual([]);
    const authors = validatePreferences({ hiddenAuthors: [{ key: 'ann author', label: 'Ann Author', hiddenAt: AT }] }, stored);
    expect(authors).toMatchObject({ hidden: ['for-you'], hiddenAuthors: [{ key: 'ann author', label: 'Ann Author', hiddenAt: AT }] });
  });

  it('refuses a malformed entry instead of dropping it', () => {
    expect(() => validatePreferences({ hiddenBooks: [{ key: '', label: 'x', hiddenAt: AT }] }, stored)).toThrow(BadRequestException);
    expect(() => validatePreferences({ hiddenAuthors: [{ key: 'a', label: 'A', hiddenAt: 'yesterday' }] }, stored)).toThrow(BadRequestException);
  });
});
