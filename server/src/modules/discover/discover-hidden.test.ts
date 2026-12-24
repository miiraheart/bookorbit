import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { DISCOVER_HIDDEN_LIMIT_ERROR_CODE, type DiscoverShelfKey } from '@bookorbit/types';

import { discoverEntry } from './discover.fixtures';
import { authorKey, hiddenBy, withoutHidden } from './discover-hidden';
import { HIDDEN_LIMIT, normalizePreferences, validatePreferences, withHiddenEntry, withoutHiddenEntry } from './discover-limits';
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

  it('keeps hiding an author whose name grows past 300 characters when keyed', () => {
    const name = '\u0958'.repeat(200);
    expect(name.length).toBe(200);
    expect(name.normalize('NFKD').length).toBeGreaterThan(300);
    const read = normalizePreferences({ hiddenAuthors: [{ key: 'old', label: name, hiddenAt: AT }] });
    expect(read.hiddenAuthors).toHaveLength(1);
    expect(read.hiddenAuthors[0].key.length).toBeLessThanOrEqual(300);
    expect(hiddenBy(read)(item([name]))).toBe(true);
    const saved = withHiddenEntry(normalizePreferences(null), 'authors', { key: name, label: name }, AT);
    expect(hiddenBy(saved)(item([name]))).toBe(true);
    expect(withoutHiddenEntry(saved, 'authors', saved.hiddenAuthors[0].key).hiddenAuthors).toEqual([]);
  });

  it('never leaves half of a character at the end of a cut key', () => {
    const name = '\uFB01a' + '\u{20000}'.repeat(149);
    expect(name.length).toBe(300);
    const key = authorKey(name);
    expect(key.length).toBe(299);
    expect(key.length).toBeLessThanOrEqual(300);
    expect(key).not.toMatch(/[\uD800-\uDBFF]$/);
    expect(authorKey(key)).toBe(key);
    expect(hiddenBy(normalizePreferences({ hiddenAuthors: [{ key: 'old', label: name, hiddenAt: AT }] }))(item([name]))).toBe(true);
  });

  it('keeps the newest of two stored spellings of one author last', () => {
    const LATER = '2026-12-18T10:00:00.000Z';
    const read = normalizePreferences({
      hiddenAuthors: [
        { key: 'Ann Author', label: 'Ann Author', hiddenAt: AT },
        { key: 'bob author', label: 'Bob Author', hiddenAt: AT },
        { key: 'ann author', label: 'Ann Author', hiddenAt: LATER },
      ],
    });
    expect(read.hiddenAuthors).toEqual([
      { key: 'bob author', label: 'Bob Author', hiddenAt: AT },
      { key: 'ann author', label: 'Ann Author', hiddenAt: LATER },
    ]);
  });
});

describe('Saving hidden books and authors', () => {
  const stored = normalizePreferences({
    order: ['top-week'],
    hidden: ['for-you'],
    hiddenBooks: [{ key: '1', label: 'One', hiddenAt: AT }],
    hiddenAuthors: [],
  });
  const LATER = '2026-12-18T10:00:00.000Z';

  it('keeps her hidden entries when only the shelf choices are saved', () => {
    const saved = validatePreferences({ order: stored.order, hidden: [] }, stored);
    expect(saved.hiddenBooks).toEqual([{ key: '1', label: 'One', hiddenAt: AT }]);
    expect(saved.hidden).toEqual([]);
  });

  it('adds one entry to the stored ones, the newest last, and keeps everything else', () => {
    const books = withHiddenEntry(stored, 'books', { key: '2', label: 'Two' }, LATER);
    expect(books.hiddenBooks).toEqual([
      { key: '1', label: 'One', hiddenAt: AT },
      { key: '2', label: 'Two', hiddenAt: LATER },
    ]);
    expect(books).toMatchObject({ order: stored.order, hidden: ['for-you'], hiddenAuthors: [], hiddenLists: [] });
    const again = withHiddenEntry(books, 'books', { key: '1', label: 'One' }, LATER);
    expect(again.hiddenBooks.map((entry) => [entry.key, entry.hiddenAt])).toEqual([
      ['2', LATER],
      ['1', LATER],
    ]);
  });

  it('keys an author by the folded name and removes it by either spelling', () => {
    const authors = withHiddenEntry(stored, 'authors', { key: 'Ann Author', label: 'Ann Author' }, LATER);
    expect(authors.hiddenAuthors).toEqual([{ key: 'ann author', label: 'Ann Author', hiddenAt: LATER }]);
    expect(withoutHiddenEntry(authors, 'authors', 'ANN  AUTHOR!').hiddenAuthors).toEqual([]);
    expect(withoutHiddenEntry(authors, 'books', '1').hiddenBooks).toEqual([]);
    expect(withoutHiddenEntry(authors, 'lists', 'missing')).toEqual(authors);
  });

  it('refuses a new entry past the limit instead of dropping her oldest one', () => {
    const full = normalizePreferences({
      hiddenBooks: Array.from({ length: HIDDEN_LIMIT }, (_, index) => ({ key: String(index), label: `Book ${index}`, hiddenAt: AT })),
    });
    expect(() => withHiddenEntry(full, 'books', { key: 'new', label: 'New' }, LATER)).toThrow(BadRequestException);
    try {
      withHiddenEntry(full, 'books', { key: 'new', label: 'New' }, LATER);
    } catch (error) {
      expect((error as BadRequestException).getResponse()).toMatchObject({
        errorCode: DISCOVER_HIDDEN_LIMIT_ERROR_CODE,
        errorMeta: { limit: HIDDEN_LIMIT },
      });
    }
    const again = withHiddenEntry(full, 'books', { key: '0', label: 'Book 0' }, LATER);
    expect(again.hiddenBooks).toHaveLength(HIDDEN_LIMIT);
    expect(again.hiddenBooks.at(-1)).toEqual({ key: '0', label: 'Book 0', hiddenAt: LATER });
  });

  it('refuses an entry it could not keep instead of storing it broken', () => {
    expect(() => withHiddenEntry(stored, 'books', { key: '', label: 'x' }, LATER)).toThrow(BadRequestException);
    expect(() => withHiddenEntry(stored, 'books', { key: '3', label: 'x'.repeat(301) }, LATER)).toThrow(BadRequestException);
    expect(() => withHiddenEntry(stored, 'authors', { key: '...', label: '...' }, LATER)).toThrow(BadRequestException);
  });
});
