import { readFileSync } from 'fs';
import { join } from 'path';

import { DiscoverChallengeError, DiscoverFetcher, type DiscoverFetchDeps } from '../goodreads-http/discover-fetcher';
import { DiscoverPace } from '../goodreads-http/discover-pace';
import { GOODREADS_POLITENESS } from '../goodreads-http/goodreads-http.config';
import { readList } from './goodreads-list-reader';

const fixture = (name: string) => readFileSync(join(__dirname, '../discover/test-fixtures', name), 'utf8');
const PAGE1 = fixture('list-show-best-books.html');
const PAGE2 = fixture('list-show-best-books-page2.html').replace(/<a class="next_page"[^>]*>/g, '<span>');

function fetcherFor(pages: Record<string, { status: number; body: string }>, paths: string[] = []): DiscoverFetcher {
  const deps: DiscoverFetchDeps = {
    now: () => 0,
    sleep: () => Promise.resolve(),
    fetch: (url) => {
      const path = url.replace('https://www.goodreads.com', '');
      paths.push(path);
      const answer = pages[path] ?? { status: 404, body: '' };
      const res = new Response(answer.body, { status: answer.status });
      Object.defineProperty(res, 'url', { value: url });
      return Promise.resolve(res);
    },
  };
  return new DiscoverFetcher(deps, { ...GOODREADS_POLITENESS, spacingMs: 0 }, new DiscoverPace());
}

describe('readList', () => {
  it('reads every page of a followed list, each book once with every author, and its name', async () => {
    const paths: string[] = [];
    const list = await readList(
      fetcherFor({ '/list/show/1': { status: 200, body: PAGE1 }, '/list/show/1.Best_Books_Ever?page=2': { status: 200, body: PAGE2 } }, paths),
      '1',
    );
    expect(paths).toEqual(['/list/show/1', '/list/show/1.Best_Books_Ever?page=2']);
    expect(list?.complete).toBe(true);
    expect(list?.name).toBe('Best Books Ever');
    expect(list!.books.length).toBeGreaterThan(30);
    expect(new Set(list!.books.map((book) => book.goodreadsId)).size).toBe(list!.books.length);
    expect(list!.books.every((book) => book.authors.length > 0)).toBe(true);
  });

  it('says a list read up to the page cap is partial', async () => {
    const list = await readList(fetcherFor({ '/list/show/1': { status: 200, body: PAGE1 } }), '1', 1);
    expect(list?.complete).toBe(false);
    expect(list!.books.length).toBe(30);
  });

  it('answers null for a list that does not exist, and stops on a bot check instead of reading an empty list', async () => {
    expect(await readList(fetcherFor({}), '9')).toBeNull();
    const challenge = '<html><head><title></title></head><body><script>window.awsWafCookieDomainList = [];</script>captcha</body></html>';
    await expect(readList(fetcherFor({ '/list/show/5': { status: 200, body: challenge } }), '5')).rejects.toBeInstanceOf(DiscoverChallengeError);
  });

  it('refuses an id that is not a number', async () => {
    await expect(readList(fetcherFor({}), '../x')).rejects.toThrow(/refused/);
  });
});
