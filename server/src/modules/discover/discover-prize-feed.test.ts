import { readFileSync } from 'fs';
import { join } from 'path';

import { describe, expect, it } from 'vitest';

import { ALL_PRIZES } from './discover-french.config';
import { fetchPrizeFeed } from './discover-feeds';
import type { DiscoverFetcher } from './discover-fetcher';
import { parseAwardPage } from './parsers/goodreads-award.parser';

const page = (name: string) => readFileSync(join(__dirname, 'test-fixtures', name), 'utf8');
const ELBAKIN = ALL_PRIZES.find((prize) => prize.key === 'elbakin')!;

function fetcherFor(pages: Record<string, string>) {
  const asked: string[] = [];
  const fetcher = {
    page: (path: string) => {
      asked.push(path);
      return Promise.resolve(pages[path] ?? null);
    },
  } as unknown as DiscoverFetcher;
  return { fetcher, asked };
}

describe('juried prize feeds', () => {
  it('keeps the Elbakin winners filed under "français" as well as "francophone" and "traduit"', async () => {
    const html = page('award-elbakin.html');
    const francais = parseAwardPage(html).rows.filter((row) => /fantasy français$/i.test(row.category));
    expect(francais.length).toBeGreaterThan(0);
    const { fetcher } = fetcherFor({ [ELBAKIN.path]: html, [`${ELBAKIN.path}?page=2`]: '<html><body></body></html>' });
    const feed = await fetchPrizeFeed(fetcher, { ...ELBAKIN, keepNewest: 100 }, 2000);
    const kept = new Set(feed.entries.map((entry) => entry.book.goodreadsId));
    expect(francais.every((row) => kept.has(row.goodreadsId))).toBe(true);
  });

  it('reads on past a page that holds only other categories, instead of stopping there', async () => {
    const html = page('award-elbakin.html');
    const otherCategoriesOnly = html.replace(/Meilleur roman fantasy/g, 'Autre prix');
    const second = `${ELBAKIN.path}?page=2`;
    const { fetcher, asked } = fetcherFor({ [ELBAKIN.path]: otherCategoriesOnly, [second]: html.replace(/href="[^"]*\?page=2"/g, 'href="#"') });
    const feed = await fetchPrizeFeed(fetcher, { ...ELBAKIN, keepNewest: 5 }, 2000);
    expect(asked).toEqual([ELBAKIN.path, second]);
    expect(feed.entries.length).toBeGreaterThan(0);
  });
});
