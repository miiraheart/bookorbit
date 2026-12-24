import { describe, expect, it } from 'vitest';

import { resolveSeriesOwnership, type OwnershipBook, type OwnershipEntry, type OwnershipHit } from './series-ownership';

const entry = (id: number, position: string | null, title: string, kind: OwnershipEntry['kind'] = 'main'): OwnershipEntry => ({
  id,
  position,
  title,
  kind,
  authors: ['Robert Jordan'],
});

const EYE = entry(1, '1', 'The Eye of the World');
const HUNT = entry(2, '2', 'The Great Hunt');
const DRAGON = entry(3, '3', 'The Dragon Reborn');
const CROWN = entry(7, '7', 'A Crown of Swords');

const book = (bookId: number, title: string, extra: Partial<OwnershipBook> = {}): OwnershipBook => ({
  bookId,
  title,
  subtitle: null,
  authors: ['Robert Jordan'],
  abridged: false,
  inSeries: true,
  chapter: false,
  position: null,
  folderName: null,
  ...extra,
});

function resolve(entries: OwnershipEntry[], books: OwnershipBook[], hits: Record<number, OwnershipHit[]> = {}, seriesName = 'The Wheel of Time') {
  const result = resolveSeriesOwnership({
    seriesName,
    entries,
    books,
    hits: new Map(Object.entries(hits).map(([id, list]) => [Number(id), list])),
  });
  return { copies: Object.fromEntries(result.copies), doubts: Object.fromEntries(result.doubts) };
}

const hit = (bookId: number, matchedOn: OwnershipHit['matchedOn'], viaBookId: number | null = null): OwnershipHit => ({
  bookId,
  matchedOn,
  viaBookId,
});

describe('resolveSeriesOwnership', () => {
  it('ties a book by its provider id for certain, whatever its title or number says', () => {
    const translated = book(10, "L'œil du monde", { position: '5' });
    expect(resolve([EYE, HUNT], [translated], { 1: [hit(10, 'work')] }).copies).toEqual({ 1: [{ bookId: 10, match: 'exact' }] });
  });

  it('trusts a shared ISBN beside the same title, and doubts it beside another one', () => {
    const outside = { inSeries: false };
    expect(resolve([EYE], [book(10, 'The Eye of the World', outside)], { 1: [hit(10, 'isbn')] }).copies).toEqual({
      1: [{ bookId: 10, match: 'exact' }],
    });
    const wrongIsbn = resolve([EYE], [book(10, 'Warrior of the Altaii', outside)], { 1: [hit(10, 'isbn')] });
    expect(wrongIsbn).toEqual({ copies: {}, doubts: { 1: [10] } });
  });

  it('counts a clear title and author match outside the series as an unconfirmed copy, beside the one in it', () => {
    const ebook = book(6674, 'The Eye of the World', { position: '1' });
    const audiobook = book(2339, 'The Eye of the World', { inSeries: false });
    expect(resolve([EYE, HUNT], [ebook, audiobook], { 1: [hit(6674, 'title'), hit(2339, 'title')] })).toEqual({
      copies: {
        1: [
          { bookId: 6674, match: 'unconfirmed' },
          { bookId: 2339, match: 'unconfirmed' },
        ],
      },
      doubts: {},
    });
  });

  it('takes an unnumbered book of the series by its title, then by the number in its title or folder', () => {
    const books = [
      book(20, 'A Crown of Swords'),
      book(21, 'The Wheel of Time, Book 2'),
      book(22, 'Le Dragon réincarné', { folderName: 'The Wheel of Time 03 [3]' }),
    ];
    expect(resolve([EYE, HUNT, DRAGON, CROWN], books).copies).toEqual({
      7: [{ bookId: 20, match: 'unconfirmed' }],
      2: [{ bookId: 21, match: 'unconfirmed' }],
      3: [{ bookId: 22, match: 'unconfirmed' }],
    });
  });

  it('takes a book by its number in the series when its title is in another language', () => {
    expect(resolve([EYE, HUNT], [book(10, 'La grande chasse', { position: '2' })]).copies).toEqual({ 2: [{ bookId: 10, match: 'unconfirmed' }] });
  });

  it('believes the title over a number that disagrees with it', () => {
    expect(resolve([EYE, HUNT], [book(10, 'The Great Hunt', { position: '1' })])).toEqual({
      copies: { 2: [{ bookId: 10, match: 'unconfirmed' }] },
      doubts: {},
    });
  });

  it('doubts a book outside the series whose title only begins like the entry', () => {
    const comic = book(10, 'The Eye of the World', { subtitle: 'The Graphic Novel', inSeries: false });
    expect(resolve([EYE], [comic], { 1: [hit(10, 'title')] })).toEqual({ copies: {}, doubts: { 1: [10] } });
    const labelled = book(11, 'The Eye of the World', { subtitle: 'Book One of The Wheel of Time', inSeries: false });
    expect(resolve([EYE], [labelled], { 1: [hit(11, 'title')] }).copies).toEqual({ 1: [{ bookId: 11, match: 'unconfirmed' }] });
  });

  it('never lets an omnibus, a summary or a part stand for a whole book', () => {
    const omnibus = book(10, 'The Wheel of Time, Books 1-3', { position: '1' });
    expect(resolve([EYE], [omnibus])).toEqual({ copies: {}, doubts: { 1: [10] } });
    const summary = book(11, 'Summary of The Eye of the World', { position: '1' });
    expect(resolve([EYE], [summary])).toEqual({ copies: {}, doubts: { 1: [11] } });
  });

  it('gives one book to one entry only: two entries of the same title are settled by its number, else doubted', () => {
    const twin = entry(9, '9', 'The Eye of the World');
    expect(resolve([EYE, twin], [book(10, 'The Eye of the World', { position: '9' })]).copies).toEqual({ 9: [{ bookId: 10, match: 'unconfirmed' }] });
    expect(resolve([EYE, twin], [book(10, 'The Eye of the World')])).toEqual({ copies: {}, doubts: { 1: [10], 9: [10] } });
  });

  it('prefers the book itself to another edition listed under the same title', () => {
    const part = entry(8, '1.5', 'The Eye of the World', 'edition');
    expect(resolve([EYE, part], [book(10, 'The Eye of the World')]).copies).toEqual({ 1: [{ bookId: 10, match: 'unconfirmed' }] });
  });

  it('counts an edition linked to a copy with that copy, and drops a doubt once the entry is owned', () => {
    const owned = book(10, 'The Eye of the World', { inSeries: false });
    const linked = book(11, 'Die Suche nach dem Auge der Welt', { inSeries: false });
    const comic = book(12, 'The Eye of the World', { subtitle: 'The Graphic Novel', inSeries: false });
    expect(resolve([EYE], [owned, linked, comic], { 1: [hit(10, 'work'), hit(11, 'link', 10), hit(12, 'title')] })).toEqual({
      copies: {
        1: [
          { bookId: 10, match: 'exact' },
          { bookId: 11, match: 'exact' },
        ],
      },
      doubts: {},
    });
  });

  it('does not take "Dune: House Atreides" for "Dune", filed in the series with a number, another author or neither', () => {
    const dune = { ...entry(1, '1', 'Dune'), authors: ['Frank Herbert'] };
    const prequel = { title: 'Dune: House Atreides', authors: ['Brian Herbert'] };
    expect(resolve([dune], [book(10, prequel.title, { ...prequel, position: '7' })], {}, 'Dune')).toEqual({ copies: {}, doubts: {} });
    expect(resolve([dune], [book(10, prequel.title, prequel)], {}, 'Dune').copies).toEqual({});
  });

  it('reads the title after the series name when a book is named "Series: Title"', () => {
    const authors = ['Sarah J. Maas'];
    const entries = [
      { ...entry(1, '1', 'Throne of Glass'), authors },
      { ...entry(2, '2', 'Crown of Midnight'), authors },
    ];
    const second = book(10, 'Throne of Glass: Crown of Midnight', { authors });
    expect(resolve(entries, [second], {}, 'Throne of Glass')).toEqual({ copies: { 2: [{ bookId: 10, match: 'unconfirmed' }] }, doubts: {} });
    const outside = { ...second, inSeries: false };
    expect(resolve(entries, [outside], { 1: [hit(10, 'title')], 2: [hit(10, 'title')] }, 'Throne of Glass').copies).toEqual({
      2: [{ bookId: 10, match: 'unconfirmed' }],
    });
  });

  it('doubts a copy outside the series that names no author or is another make of the book', () => {
    for (const extra of [{ authors: [] }, { abridged: true }, { title: 'The Eye of the World (Dramatized Adaptation)' }]) {
      const copy = book(10, 'The Eye of the World', { ...extra, inSeries: false });
      expect(resolve([EYE], [copy], { 1: [hit(10, 'title')] })).toEqual({ copies: {}, doubts: { 1: [10] } });
    }
  });

  it('gives a number to the book itself, not to another edition listed at the same place', () => {
    const edition: OwnershipEntry = { ...entry(2, '1', 'The Eye of the World: The Graphic Novel'), kind: 'edition' };
    const numbered = book(10, 'Wheel One', { position: '1' });
    for (const entries of [
      [EYE, edition],
      [edition, EYE],
    ]) {
      expect(resolve(entries, [numbered])).toEqual({ copies: { 1: [{ bookId: 10, match: 'unconfirmed' }] }, doubts: {} });
    }
  });

  it.each(['01', '1.0'])('reads the number %s as the first book', (position) => {
    expect(resolve([EYE], [book(10, 'Wheel One', { position })]).copies).toEqual({ 1: [{ bookId: 10, match: 'unconfirmed' }] });
  });

  it('never lets a chapter or an issue stand for the volume of its number', () => {
    expect(resolve([entry(12, '12', 'Volume 12')], [book(10, 'The Wheel of Time #12', { chapter: true })])).toEqual({ copies: {}, doubts: {} });
  });

  it('leaves a book of the series that no entry names to neither', () => {
    expect(resolve([EYE], [book(10, 'A Fire Within the Ways')])).toEqual({ copies: {}, doubts: {} });
  });
});
