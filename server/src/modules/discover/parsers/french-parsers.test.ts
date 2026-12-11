import { readFileSync } from 'fs';
import { join } from 'path';

import { describe, expect, it } from 'vitest';

import { FRENCH_GENRE_PRIZES, WIKI_PRIZES } from '../discover-french.config';
import { prizeSection, selectPrizeRows } from '../discover-feeds';
import { parseAwardPage } from './goodreads-award.parser';
import { parseAutocomplete } from './goodreads-autocomplete.parser';
import { parseNoosfereBook, parseNoosfereMonth } from './noosfere.parser';
import { parseLivraddictTop, parseParisReserved } from './reader-lists.parser';
import { parseWikiPrize } from './wikipedia-prize.parser';

const fixture = (name: string) => readFileSync(join(__dirname, '..', 'test-fixtures', name), 'utf8');
const wiki = (key: string) => WIKI_PRIZES.find((prize) => prize.key === key)!;
const prize = (key: string) => FRENCH_GENRE_PRIZES.find((entry) => entry.key === key)!;

describe('French Wikipedia prize pages', () => {
  it('reads Utopiales winners as "year : author, title", leaving out the nominees listed under each winner', () => {
    const winners = parseWikiPrize(fixture('wiki-utopiales.html'), wiki('utopiales'));
    expect(winners).toHaveLength(36);
    expect(winners.find((winner) => winner.year === 2026 && !winner.label)).toEqual({
      year: 2026,
      title: 'Les Dieux lents',
      author: 'Claire North',
      tabs: ['science-fiction'],
      label: null,
    });
    expect(winners.find((winner) => winner.year === 2025 && winner.label === 'jeunesse')).toMatchObject({
      title: 'Nous',
      author: 'Christelle Dabos',
      tabs: ['young-adult'],
    });
    expect(winners.some((winner) => winner.title === 'Sweet Harmony')).toBe(false);
  });

  it('reads Imaginales winners as "year : title par author", without footnotes or translators', () => {
    const winners = parseWikiPrize(fixture('wiki-imaginales.html'), wiki('imaginales'));
    expect(winners).toHaveLength(67);
    expect(winners.find((winner) => winner.year === 2026 && winner.label === 'roman francophone')).toMatchObject({
      title: 'Festin de larmes',
      author: 'Morgane Caussarieu et Vincent Tassy',
      tabs: ['fantasy'],
    });
    expect(winners.find((winner) => winner.year === 2013 && winner.label === 'roman étranger')).toMatchObject({
      title: "L'Alliage de la justice",
      author: 'Brandon Sanderson',
    });
  });

  it('reads the Quais du Polar readers prize from the festival page, publisher left out', () => {
    const winners = parseWikiPrize(fixture('wiki-quais-du-polar.html'), wiki('quais-du-polar'));
    expect(winners).toHaveLength(34);
    expect(winners.find((winner) => winner.year === 2024 && !winner.label)).toMatchObject({
      title: 'Personne ne meurt à Longyearbyen',
      author: 'Morgan Audic',
      tabs: ['mystery-thriller'],
    });
  });

  it('reads the Incorruptibles for the two oldest classes, whichever way a year writes its lines', () => {
    const winners = parseWikiPrize(fixture('wiki-incorruptibles.html'), wiki('incorruptibles'));
    expect(winners).toHaveLength(21);
    const year = (y: number) => winners.filter((winner) => winner.year === y).map((winner) => [winner.label, winner.title, winner.author]);
    expect(year(2025)).toEqual([
      ['5e/4e', 'Championnes', 'Mathilde Tournier'],
      ['3e/Lycée', 'Gazelle Punch', 'Nancy Guilbert'],
    ]);
    expect(year(2024)).toEqual([
      ['5e/4e', 'Le milieu de nous deux', 'Jean Tévélis'],
      ['3e/Lycée', 'Nos corps jugés', 'Catherine Cuenca'],
    ]);
    expect(winners.every((winner) => winner.tabs.includes('young-adult'))).toBe(true);
  });
});

describe('French genre prizes on Goodreads', () => {
  it("files the Grand Prix de l'Imaginaire novels under SF and fantasy, and its youth novels under young adult", () => {
    const rows = parseAwardPage(fixture('award-grand-prix-imaginaire.html')).rows;
    const kept = selectPrizeRows(rows, prize('grand-prix-imaginaire'), 2017).kept;
    const tabs = kept.map((row) => prizeSection(prize('grand-prix-imaginaire'), row.category)!.tabs.join('+'));
    expect(tabs.filter((tab) => tab === 'science-fiction+fantasy')).toHaveLength(10);
    expect(tabs.filter((tab) => tab === 'young-adult')).toHaveLength(10);
    expect(kept.every((row) => !/Essai|Nouvelle/.test(row.category))).toBe(true);
  });

  it('keeps the newest winners of a prize Goodreads stopped listing, whatever their year', () => {
    const rows = parseAwardPage(fixture('award-masterton.html')).rows;
    const kept = selectPrizeRows(rows, prize('masterton'), 0).kept;
    expect(kept.length).toBeGreaterThanOrEqual(10);
    expect(Math.max(...kept.map((row) => row.year))).toBe(2013);
    expect(selectPrizeRows(rows, prize('masterton'), 2017).kept).toEqual([]);
  });
});

describe('Goodreads autocomplete', () => {
  it('reads the books of an answer, with a large cover from the Goodreads hosts', () => {
    const [book] = parseAutocomplete(fixture('autocomplete-festin.json'));
    expect(book).toMatchObject({
      goodreadsId: '223329896',
      bareTitle: 'Festin de larmes',
      authors: ['Vincent Tassy'],
      avgRating: 4.11,
      ratingsCount: 147,
    });
    expect(book.coverUrl).toMatch(/223329896\._SY475_\.jpg$/);
  });

  it('gives nothing for an answer that is not a list of books', () => {
    expect(parseAutocomplete('<html>challenge</html>')).toEqual([]);
    expect(parseAutocomplete('{"a":1}')).toEqual([]);
    expect(parseAutocomplete('[{"bookId":"x","title":"Bad"}]')).toEqual([]);
  });
});

describe('nooSFere', () => {
  const page = (name: string) => readFileSync(join(__dirname, '..', 'test-fixtures', name), 'latin1');

  it("reads a month's releases in page order, one book per title and author, last names in usual case", () => {
    const books = parseNoosfereMonth(page('noosfere-month.html'));
    expect(books).toHaveLength(15);
    expect(books[0]).toEqual({ numLivre: '2146645865', title: 'Lorsque nous étions morts', author: 'Mathieu Guibé' });
    expect(books.find((book) => book.title === 'Le Dieu des flammes')).toEqual({
      numLivre: '2146646026',
      title: 'Le Dieu des flammes',
      author: 'R.F. Kuang',
    });
    expect(books.filter((book) => book.title === 'Le Dieu des flammes')).toHaveLength(1);
  });

  it('reads a book page: ISBN, reissue or not, and its tags', () => {
    expect(parseNoosfereBook(page('noosfere-book-2146646955.html'))).toEqual({
      isbn13: '9782382020708',
      reissue: false,
      tags: ['fantasy', 'origine : france'],
    });
    expect(parseNoosfereBook(page('noosfere-book-2146646443.html'))).toMatchObject({
      isbn13: '9781836096313',
      reissue: true,
      tags: ['science-fiction', 'origine : royaume-uni'],
    });
    expect(parseNoosfereBook(page('noosfere-book-2146645865.html'))).toMatchObject({ reissue: true, tags: ['fantastique', 'origine : france'] });
  });
});

describe('French reader lists', () => {
  it('reads a Livraddict genre top in rank order, each book with its first author', () => {
    const books = parseLivraddictTop(fixture('livraddict-fantasy.html'));
    expect(books).toHaveLength(100);
    expect(books[0]).toEqual({ title: 'Le Pacte des Marchombres, tome 3 : Ellana : La prophétie', author: 'Pierre Bottero' });
    expect(books[5]).toEqual({ title: 'Le Seigneur des Anneaux, intégrale', author: 'J. R. R. Tolkien' });
  });

  it("reads Paris' most reserved books, most reserved first, names in usual order", () => {
    const books = parseParisReserved(fixture('paris-reserved.json'));
    expect(books).toHaveLength(30);
    expect(books.slice(0, 3)).toEqual([
      { title: 'Mon vrai nom est Elisabeth', author: 'Adèle Yon' },
      { title: 'Un avenir radieux', author: 'Pierre Lemaitre' },
      { title: 'La femme de ménage voit tout', author: 'Freida McFadden' },
    ]);
    expect(parseParisReserved('<html>')).toEqual([]);
  });
});
