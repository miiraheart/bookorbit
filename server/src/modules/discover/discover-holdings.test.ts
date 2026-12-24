import { readFileSync } from 'fs';
import { join } from 'path';

import { describe, expect, it, vi } from 'vitest';
import type { BookRequestAvailability } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import type { BookService } from '../book/book.service';
import type { BookRequestService } from '../book-request/book-request.service';
import type { GoodreadsRepository } from '../goodreads/goodreads.repository';
import { discoverEntry } from './discover.fixtures';
import { DiscoverChallengeError, type DiscoverFetcher } from './discover-fetcher';
import { holdingsOf } from './discover-holdings';
import type { DiscoverHoldingsRepository, OwnershipPair } from './discover-holdings.repository';
import { DiscoverItemsService } from './discover-items.service';
import type { DiscoverListsRepository } from './discover-lists.repository';
import { settleOwnership } from './discover-ownership-pass';
import type { StoredMatch } from './discover-title-matcher';
import type { DiscoverRepository } from './discover.repository';
import { parseEditionFacts, parseWorkId } from './parsers/goodreads-work.parser';

const fixture = (name: string) => readFileSync(join(__dirname, 'test-fixtures', name), 'utf8');
const NOW = Date.parse('2026-12-11T03:30:00Z');

describe('What the library holds of a book', () => {
  it('names the formats a reader picks between, and which medium is there', () => {
    expect(holdingsOf(['epub', 'pdf', 'kepub', 'jpg', 'opf'])).toEqual({ formats: ['EPUB', 'PDF'], ebook: true, audiobook: false });
    expect(holdingsOf(['m4b', 'cue', 'json'])).toEqual({ formats: ['M4B'], ebook: false, audiobook: true });
    expect(holdingsOf(['epub', 'm4b'])).toEqual({ formats: ['EPUB', 'M4B'], ebook: true, audiobook: true });
    expect(holdingsOf(['jpg', 'opf'])).toBeNull();
  });
});

describe('Settling ownership by Goodreads work', () => {
  it('reads the one work of a Goodreads book page: two editions of The Hunger Games share it', () => {
    expect(parseWorkId(fixture('book-work-18626858.html'))).toBe('2792775');
    expect(parseWorkId(fixture('book-work-2767052.html'))).toBe('2792775');
    expect(parseEditionFacts(fixture('book-work-18626858.html'))).toEqual({ workId: '2792775', language: 'english' });
    expect(parseWorkId('<html></html>')).toBeNull();
  });

  function setup(
    pairs: OwnershipPair[],
    known: Record<string, StoredMatch> = {},
    answer: (path: string) => string | null = () => null,
    prizeEditions: string[] = [],
    /** Requests a path costs beyond the first: the fetcher's retries after a 429 or a 5xx. */
    retries: Record<string, number> = {},
  ) {
    const paths: string[] = [];
    let retried = 0;
    const saved: unknown[][] = [];
    const fetcher = {
      page: (path: string) => {
        paths.push(path);
        retried += retries[path] ?? 0;
        return Promise.resolve(answer(path));
      },
      get requests() {
        return paths.length + retried;
      },
    } as unknown as DiscoverFetcher;
    const languages: [string, string][] = [];
    const holdings = {
      unsettledPairs: vi.fn(() => Promise.resolve(pairs)),
      uncheckedPrizeEditions: vi.fn(() => Promise.resolve(prizeEditions)),
      saveEditionLanguage: (id: string, language: string) => {
        languages.push([id, language]);
        return Promise.resolve();
      },
      languages,
    } as unknown as DiscoverHoldingsRepository & { languages: [string, string][] };
    const store = {
      matches: (keys: readonly string[]) => Promise.resolve(new Map(keys.filter((key) => known[key]).map((key) => [key, known[key]]))),
      saveMatch: (...args: unknown[]) => {
        saved.push(args.map((arg) => (arg instanceof Date ? 'now' : arg)));
        return Promise.resolve();
      },
    };
    return { run: (budget = 30) => settleOwnership(fetcher, holdings, store, NOW, budget), paths, saved, holdings, store };
  }

  it('reads both sides of a pair from autocomplete, never a book page: an id through its title, an ISBN as such', async () => {
    const pages: Record<string, string> = {
      '/book/auto_complete?format=json&q=the%20hunger%20games':
        '[{"bookId":"2767052","workId":"2792775","title":"The Hunger Games"},{"bookId":"18626858","workId":"2792775","title":"The Hunger Games"}]',
      '/book/auto_complete?format=json&q=9782226517692':
        '[{"bookId":"256201142","workId":"300004695","title":"Morsures","author":{"name":"Maxime Chattam"}}]',
    };
    const { run, paths, saved } = setup(
      [
        { itemKey: 'gr:2767052', libraryKey: 'gr:18626858', title: 'the hunger games', author: null, copyAuthor: null },
        { itemKey: 'gr:256201142', libraryKey: 'isbn:9782226517692', title: 'morsures', author: null, copyAuthor: null },
      ],
      { 'gr:256201142': { goodreadsId: '256201142', checkedAt: new Date(NOW - 1000), workId: '300004695' } },
      (path) => pages[path] ?? null,
    );
    expect(await run()).toBe(2);
    expect(paths).toEqual(['/book/auto_complete?format=json&q=the%20hunger%20games', '/book/auto_complete?format=json&q=9782226517692']);
    expect(saved).toEqual([
      ['gr:2767052', '2767052', 'now', '2792775'],
      ['gr:18626858', '18626858', 'now', '2792775'],
      ['isbn:9782226517692', '256201142', 'now', '300004695'],
    ]);
  });

  it('asks for the title with the first author, as the title matcher does', async () => {
    const { run, paths } = setup([{ itemKey: 'gr:5', libraryKey: 'gr:6', title: 'circe', author: 'Madeline Miller', copyAuthor: null }]);
    await run();
    expect(paths[0]).toBe('/book/auto_complete?format=json&q=circe%20Madeline%20Miller');
  });

  it('sends one search per question in a night: a second copy of the same title reuses the answer', async () => {
    const { run, paths, saved } = setup(
      [
        { itemKey: 'gr:5', libraryKey: 'gr:6', title: 'rare', author: null, copyAuthor: null },
        { itemKey: 'gr:5', libraryKey: 'gr:7', title: 'rare', author: null, copyAuthor: null },
      ],
      {},
      () => '[{"bookId":"50","workId":"500","title":"Rare"}]',
    );
    expect(await run()).toBe(1);
    expect(paths).toEqual(['/book/auto_complete?format=json&q=rare']);
    expect(saved.map((entry) => entry[0]).sort()).toEqual(['gr:5', 'gr:50', 'gr:6', 'gr:7']);
  });

  it('keeps a Goodreads id its title search does not return as a miss, to ask again later', async () => {
    const { run, saved } = setup(
      [{ itemKey: 'gr:5', libraryKey: 'gr:6', title: 'rare', author: null, copyAuthor: null }],
      {},
      () => '[{"bookId":"6","workId":"60","title":"Rare"}]',
    );
    expect(await run()).toBe(1);
    expect(saved).toEqual([
      ['gr:6', '6', 'now', '60'],
      ['gr:5', '5', 'now', null],
    ]);
  });

  it('never gives a book the work of another book with the same title: Dark Matter by Paver is not Crouch’s', async () => {
    const crouch = '{"bookId":"27833670","workId":"47581016","title":"Dark Matter","author":{"name":"Blake Crouch"}}';
    const paver = '{"bookId":"8350864","workId":"13200441","title":"Dark Matter","author":{"name":"Michelle Paver"}}';
    const pages: Record<string, string> = {
      '/book/auto_complete?format=json&q=dark%20matter%20Michelle%20Paver': `[${crouch},${paver}]`,
      '/book/auto_complete?format=json&q=9781101904220': `[${crouch}]`,
      '/book/auto_complete?format=json&q=dark%20matter%20Blake%20Crouch': `[${crouch}]`,
    };
    const { run, saved } = setup(
      [
        { itemKey: 'gr:8350864', libraryKey: 'isbn:9781101904220', title: 'dark matter', author: 'Michelle Paver', copyAuthor: null },
        { itemKey: 'gr:8350865', libraryKey: 'gr:27833670', title: 'dark matter', author: 'Michelle Paver', copyAuthor: 'Blake Crouch' },
      ],
      {},
      (path) => pages[path] ?? null,
    );
    await run();
    const workOf = new Map(saved.map(([key, , , work]) => [key, work]));
    expect(workOf.get('gr:8350864')).toBe('13200441');
    expect(workOf.get('isbn:9781101904220')).toBe('47581016');
    expect(workOf.get('gr:27833670')).toBe('47581016');
    // An edition id Paver's search does not return stays a miss, never Crouch's work.
    expect(workOf.get('gr:8350865')).toBeNull();
  });

  it('asks a copy known by its Goodreads id with the copy’s own author, and lets a later answer of the night beat a miss', async () => {
    const pages: Record<string, string> = {
      '/book/auto_complete?format=json&q=x%20A': '[]',
      '/book/auto_complete?format=json&q=x%20B': '[{"bookId":"5","workId":"50","title":"X"},{"bookId":"6","workId":"60","title":"X"}]',
    };
    const { run, paths, saved } = setup(
      [{ itemKey: 'gr:5', libraryKey: 'gr:6', title: 'x', author: 'A', copyAuthor: 'B' }],
      {},
      (path) => pages[path] ?? null,
    );
    expect(await run()).toBe(2);
    expect(paths).toEqual(['/book/auto_complete?format=json&q=x%20A', '/book/auto_complete?format=json&q=x%20B']);
    expect(saved).toEqual([
      ['gr:5', '5', 'now', '50'],
      ['gr:6', '6', 'now', '60'],
    ]);
  });

  it('keeps nothing for a key whose search Goodreads did not answer, so it is asked again the next night', async () => {
    const pair = { itemKey: 'gr:5', libraryKey: 'isbn:9780000000005', title: 'rare', author: null, copyAuthor: null };
    const timeout = Object.assign(new Error('timeout'), { name: 'AbortError' });
    const failing = setup([pair], {}, () => {
      throw timeout;
    });
    expect(await failing.run()).toBe(2);
    expect(failing.saved).toEqual([]);
    const maintenance = setup([pair], {}, () => '<html><body>Down for maintenance</body></html>');
    expect(await maintenance.run()).toBe(2);
    expect(maintenance.saved).toEqual([]);
  });

  it('keeps a miss for both sides when Goodreads answers with no book or no page at all', async () => {
    const pair = { itemKey: 'gr:5', libraryKey: 'isbn:9780000000005', title: 'rare', author: null, copyAuthor: null };
    const empty = setup([pair], {}, () => '[]');
    await empty.run();
    expect(empty.saved).toEqual([
      ['isbn:9780000000005', null, 'now', null],
      ['gr:5', '5', 'now', null],
    ]);
    const gone = setup([pair], {}, () => null);
    await gone.run();
    expect(gone.saved.map((entry) => entry[0])).toEqual(['isbn:9780000000005', 'gr:5']);
  });

  it('gives ownership at least 25 of the 40 checks and prize editions at most 15, either taking what the other leaves', async () => {
    const pairs = [...Array(40).keys()].map((n) => ({
      itemKey: `gr:${1000 + n}`,
      libraryKey: `isbn:${2000 + n}`,
      title: `book ${n}`,
      author: null,
      copyAuthor: null,
    }));
    const editions = [...Array(30).keys()].map((n) => String(3000 + n));
    const edition = (path: string) => /\/book\/show\/3\d{3}$/.test(path);
    const busy = setup(pairs, {}, () => null, editions);
    expect(await busy.run(40)).toBe(40);
    expect(busy.paths.filter((path) => !edition(path))).toHaveLength(25);
    expect(busy.paths.filter(edition)).toHaveLength(15);
    expect(busy.paths[0]).toBe('/book/auto_complete?format=json&q=book%200');
    const fewPairs = setup(pairs.slice(0, 2), {}, () => null, editions);
    expect(await fewPairs.run(40)).toBe(34);
    expect(fewPairs.paths.filter((path) => !edition(path))).toHaveLength(4);
    expect(fewPairs.paths.filter(edition)).toHaveLength(30);
    const fewEditions = setup(pairs, {}, () => null, editions.slice(0, 3));
    expect(await fewEditions.run(40)).toBe(40);
    expect(fewEditions.paths.filter(edition)).toHaveLength(3);
  });

  it('counts the requests a check sends, retries included, against the night’s allowance', async () => {
    const editions = ['301', '302', '303'];
    const { run, paths } = setup(
      [{ itemKey: 'gr:5', libraryKey: 'isbn:9780000000005', title: 'five', author: null, copyAuthor: null }],
      { 'gr:5': { goodreadsId: '5', checkedAt: new Date(NOW - 1000), workId: '50' } },
      () => null,
      editions,
      {
        '/book/auto_complete?format=json&q=9780000000005': 1,
      },
    );
    // The lookup took two requests (one retry), so an allowance of 4 leaves room for two edition pages, not three.
    expect(await run(4)).toBe(4);
    expect(paths).toEqual(['/book/auto_complete?format=json&q=9780000000005', '/book/show/301', '/book/show/302']);
  });

  it('keeps the edition language of a book a French prize lists', async () => {
    const { run, saved, holdings } = setup([], {}, (path) => (path === '/book/show/111' ? fixture('book-work-2767052.html') : null), ['111']);
    expect(await run(40)).toBe(1);
    expect((holdings as unknown as { languages: [string, string][] }).languages).toEqual([['111', 'english']]);
    expect(saved[0]).toEqual(['gr:111', '111', 'now', '2792775']);
  });

  it('passes a failed write of a check on to the caller instead of skipping it as an unreadable book', async () => {
    const page = (path: string) =>
      path.startsWith('/book/show/') ? fixture('book-work-2767052.html') : '[{"bookId":"1","workId":"9","title":"One"}]';
    const ownership = setup([{ itemKey: 'gr:1', libraryKey: 'gr:2', title: 'one', author: null, copyAuthor: null }], {}, page);
    ownership.store.saveMatch = () => Promise.reject(new Error('db gone'));
    await expect(ownership.run()).rejects.toThrow('db gone');
    const editions = setup([], {}, page, ['111']);
    editions.holdings.saveEditionLanguage = () => Promise.reject(new Error('db gone'));
    await expect(editions.run()).rejects.toThrow('db gone');
  });

  it('asks nothing for a recent miss, and stops the checks on a challenge', async () => {
    const quiet = setup([{ itemKey: 'gr:1', libraryKey: 'gr:2', title: 'one', author: null, copyAuthor: null }], {
      'gr:1': { goodreadsId: '1', checkedAt: new Date(NOW - 1000), workId: null },
      'gr:2': { goodreadsId: '2', checkedAt: new Date(NOW - 1000), workId: '9' },
    });
    expect(await quiet.run()).toBe(0);
    const blocked = setup(
      [{ itemKey: 'gr:1', libraryKey: 'gr:2', title: 'one', author: null, copyAuthor: null }],
      {},
      () => '<html><div id="challenge-container"></div></html>',
    );
    await expect(blocked.run()).rejects.toBeInstanceOf(DiscoverChallengeError);
  });
});

describe('Ownership on the page', () => {
  const user = { id: 1 } as unknown as RequestUser;
  const certain = (bookId: number | null, possibly: number | null = null): BookRequestAvailability =>
    ({
      ownedBookId: bookId,
      possiblyOwnedBookId: possibly,
      possiblyOwnedTitle: possibly ? 'The Hunger Games' : null,
      existingRequestId: null,
      existingRequestStatus: null,
      alreadySubscribed: false,
    }) as BookRequestAvailability;

  function setup(answers: BookRequestAvailability[], sameWork: Map<string, number[]>, visible: number[], pending: Record<string, number[]> = {}) {
    const holdings = {
      sameWork: vi.fn(() => Promise.resolve(sameWork)),
      checking: vi.fn(() => Promise.resolve(new Map(Object.entries(pending)))),
      withLinked: vi.fn((ids: number[]) => Promise.resolve(new Map(ids.map((id) => [id, id === 6121 ? [6121, 4255] : [id]])))),
      formats: vi.fn(() =>
        Promise.resolve(
          new Map([
            [6121, ['epub', 'pdf', 'kepub']],
            [4255, ['epub']],
            [9001, ['m4b']],
          ]),
        ),
      ),
    };
    const service = new DiscoverItemsService(
      { entriesOfItems: () => Promise.resolve([]) } as unknown as DiscoverRepository,
      { all: () => Promise.resolve([]) } as unknown as DiscoverListsRepository,
      { findSnapshot: () => Promise.resolve(null), findRequests: () => Promise.resolve(new Map()) } as unknown as GoodreadsRepository,
      { checkAvailability: () => Promise.resolve(answers) } as unknown as BookRequestService,
      {
        findCardsByIds: (_: unknown, ids: number[]) => Promise.resolve(ids.filter((id) => visible.includes(id)).map((id) => ({ id }))),
        visibleBookTitles: (ids: number[]) => Promise.resolve(new Map(ids.filter((id) => visible.includes(id)).map((id) => [id, null]))),
      } as unknown as BookService,
      holdings as unknown as DiscoverHoldingsRepository,
    );
    return service;
  }

  const hungerGames = discoverEntry({ id: 1, goodreadsId: '2767052', title: 'The Hunger Games (The Hunger Games, #1)' });
  const pick = { item: hungerGames.item, entry: hungerGames, rank: 1, movement: null };

  it('owns a book through a copy of the same Goodreads work and its linked copy, and names their formats', async () => {
    const service = setup([certain(null, 4255), certain(null, 4255)], new Map([['2767052', [6121]]]), [6121, 4255]);
    const page = await service.prepare(user, [hungerGames.item], 'all');
    expect(page.toItem(pick)).toMatchObject({ bookIds: [6121, 4255], holdings: { formats: ['EPUB', 'PDF'], ebook: true, audiobook: false } });
    expect(page.toItem(pick)).not.toHaveProperty('possiblyOwnedBookId');
  });

  it('never counts a title alike as ownership: while a copy of its title is matched it is checking, then not in library', async () => {
    const pending = setup([certain(null, 4255), certain(null, 4255)], new Map(), [6121, 4255], { '2767052': [4255] });
    const page = await pending.prepare(user, [hungerGames.item], 'all');
    expect(page.toItem(pick)).toMatchObject({ bookIds: [], holdings: null, checking: true });
    expect(page.cards).toEqual([]);
    const settled = setup([certain(null, 4255), certain(null, 4255)], new Map(), [6121, 4255]);
    expect((await settled.prepare(user, [hungerGames.item], 'all')).toItem(pick)).toMatchObject({ bookIds: [], checking: false });
  });

  it('says checking only for a copy this user can see: a copy in a library hidden from them is not shown as being matched', async () => {
    const hidden = setup([certain(null), certain(null)], new Map(), [6121], { '2767052': [4255] });
    expect((await hidden.prepare(user, [hungerGames.item], 'all')).toItem(pick)).toMatchObject({ checking: false });
    const mixed = setup([certain(null), certain(null)], new Map(), [6121], { '2767052': [4255, 6121] });
    expect((await mixed.prepare(user, [hungerGames.item], 'all')).toItem(pick)).toMatchObject({ checking: true });
  });

  it('says checking when only a copy linked to the pending one is visible, as ownership will count it once settled', async () => {
    const linked = setup([certain(null), certain(null)], new Map(), [4255], { '2767052': [6121] });
    expect((await linked.prepare(user, [hungerGames.item], 'all')).toItem(pick)).toMatchObject({ checking: true });
  });

  it('asks which pending copies the requesting user may see', async () => {
    const service = setup([certain(null), certain(null)], new Map(), [4255], { '2767052': [4255] });
    const books = (service as unknown as { books: { visibleBookTitles: (ids: number[], who: unknown) => unknown } }).books;
    const seen = vi.spyOn(books, 'visibleBookTitles');
    await service.prepare(user, [hungerGames.item], 'all');
    expect(seen).toHaveBeenCalledWith([4255], user);
  });

  it('keeps a copy the request module is certain of, and leaves out the copies this user cannot see', async () => {
    const service = setup([certain(null), certain(9001)], new Map([['2767052', [6121]]]), [9001]);
    const item = (await service.prepare(user, [hungerGames.item], 'all')).toItem(pick);
    expect(item).toMatchObject({ bookIds: [9001], holdings: { formats: ['M4B'], ebook: false, audiobook: true } });
  });
});
