import { readFileSync } from 'fs';
import { join } from 'path';

import { describe, expect, it } from 'vitest';

import { LIVRADDICT_PRIZE_TABS } from '../discover-reader-lists.config';
import { parseLivraddictBookclub, parseLivraddictPrize, splitTitleAuthor } from './livraddict-events.parser';

const fixture = (name: string) => readFileSync(join(__dirname, '..', 'test-fixtures', name), 'utf8');

describe('Livraddict prize and book club pages (real pages fetched 2026-12-12)', () => {
  it('reads the nominees of a prize year still in its reading phase, five a category, French titles without the original', () => {
    const rows = parseLivraddictPrize(fixture('livraddict-prix-2026.html'));
    expect(rows).toHaveLength(90);
    expect(rows.every((row) => row.role === 'nominee')).toBe(true);
    expect(rows[0]).toEqual({
      category: 'Young Adult',
      role: 'nominee',
      title: "Les Contes de l'Aura, tome 1 : Du sang à l'esprit",
      author: 'Luna Arnold',
      coverUrl: 'https://img.livraddict.com/covers/643/643846/mincouv41943717.jpg',
    });
    expect(rows.find((row) => row.author === 'Rebecca Yarros')).toMatchObject({
      title: 'Toutes ces choses belles et précieuses',
      category: 'Romance',
    });
    const categories = [...new Set(rows.map((row) => row.category))];
    expect(categories).toContain('Fantastique / Horreur');
    expect(categories.filter((name) => LIVRADDICT_PRIZE_TABS[name]).length).toBeGreaterThanOrEqual(12);
  });

  it('reads a decided year: each category winner, and the runners-up as nominees', () => {
    const rows = parseLivraddictPrize(fixture('livraddict-prix-2025.html'));
    expect(rows.filter((row) => row.role === 'winner')).toHaveLength(15);
    expect(rows).toHaveLength(75);
    expect(rows[0]).toEqual({
      category: 'Young Adult',
      role: 'winner',
      title: "Les coquillages ne s'ouvrent qu'en été",
      author: 'Clara Héraut',
      coverUrl: 'https://img.livraddict.com/covers/594/594161/couv44726599.jpg',
    });
    expect(rows[1]).toMatchObject({ role: 'nominee', title: 'Bretzel break', author: 'Maëlle Desard' });
  });

  it('reads the book club: the coming sessions first, then the past ones, with their themes', () => {
    const sessions = parseLivraddictBookclub(fixture('livraddict-bookclub.html'));
    expect(sessions.filter((session) => session.upcoming).map((session) => session.title)).toEqual(['Le cottage de Noël', 'Blizzard']);
    expect(sessions[0]).toEqual({
      date: '19 décembre 2026',
      theme: 'Noël',
      title: 'Le cottage de Noël',
      author: 'Sarah Morgan',
      coverUrl: 'https://img.livraddict.com/covers/730/730328/mincouv6634763.jpg',
      upcoming: true,
    });
    expect(sessions[2]).toMatchObject({ title: 'Retour à Killybegs', author: 'Sorj Chalandon', upcoming: false });
    expect(sessions.length).toBeGreaterThan(200);
  });

  it('splits "title de author" at the author, keeping a particle in the name', () => {
    expect(splitTitleAuthor('Le cottage de Noël de Sarah Morgan')).toEqual({ title: 'Le cottage de Noël', author: 'Sarah Morgan' });
    expect(splitTitleAuthor('Les Heures souterraines de Delphine de Vigan')).toEqual({
      title: 'Les Heures souterraines',
      author: 'Delphine de Vigan',
    });
    expect(splitTitleAuthor("L'Étranger d'Albert Camus")).toEqual({ title: "L'Étranger", author: 'Albert Camus' });
    expect(splitTitleAuthor('Sans auteur')).toBeNull();
  });
});
