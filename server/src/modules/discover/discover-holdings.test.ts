import { readFileSync } from 'fs';
import { join } from 'path';

import { describe, expect, it, vi } from 'vitest';
import type { BookRequestAvailability, BookRequestAvailabilityQuery } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import type { BookService } from '../book/book.service';
import type { BookRequestService } from '../book-request/book-request.service';
import type { GoodreadsRepository } from '../goodreads/goodreads.repository';
import { discoverEntry } from './discover.fixtures';
import { DiscoverChallengeError, type DiscoverFetcher } from './discover-fetcher';
import { DISCOVER_OWNERSHIP, holdingsOf } from './discover-holdings';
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

  it('reads both sides of a pair: a book page for a Goodreads id, an ISBN lookup for an ISBN, and keeps each work', async () => {
    const pages: Record<string, string> = {
      '/book/show/2767052': fixture('book-work-2767052.html'),
      '/book/show/18626858': fixture('book-work-18626858.html'),
      '/book/auto_complete?format=json&q=9782226517692':
        '[{"bookId":"256201142","workId":"300004695","title":"Morsures","author":{"name":"Maxime Chattam"}}]',
    };
    const { run, paths, saved } = setup(
      [
        { itemKey: 'gr:2767052', libraryKey: 'gr:18626858' },
        { itemKey: 'gr:256201142', libraryKey: 'isbn:9782226517692' },
      ],
      { 'gr:256201142': { goodreadsId: '256201142', checkedAt: new Date(NOW - 1000), workId: '300004695' } },
      (path) => pages[path] ?? null,
    );
    expect(await run()).toBe(3);
    expect(paths).toEqual(['/book/show/2767052', '/book/show/18626858', '/book/auto_complete?format=json&q=9782226517692']);
    expect(saved).toEqual([
      ['gr:2767052', '2767052', 'now', '2792775'],
      ['gr:18626858', '18626858', 'now', '2792775'],
      ['isbn:9782226517692', '256201142', 'now', '300004695'],
    ]);
  });

  it('gives ownership at least 25 of the 40 checks and prize editions at most 15, either taking what the other leaves', async () => {
    const pairs = [...Array(40).keys()].map((n) => ({ itemKey: `gr:${1000 + n}`, libraryKey: `gr:${2000 + n}` }));
    const editions = [...Array(30).keys()].map((n) => String(3000 + n));
    const edition = (path: string) => /\/book\/show\/3\d{3}$/.test(path);
    const busy = setup(pairs, {}, () => null, editions);
    expect(await busy.run(40)).toBe(40);
    expect(busy.paths.filter((path) => !edition(path))).toHaveLength(25);
    expect(busy.paths.filter(edition)).toHaveLength(15);
    expect(busy.paths[0]).toBe('/book/show/1000');
    const fewPairs = setup(pairs.slice(0, 2), {}, () => null, editions);
    expect(await fewPairs.run(40)).toBe(34);
    expect(fewPairs.paths.filter(edition)).toHaveLength(30);
    const fewEditions = setup(pairs, {}, () => null, editions.slice(0, 3));
    expect(await fewEditions.run(40)).toBe(40);
    expect(fewEditions.paths.filter(edition)).toHaveLength(3);
  });

  it('counts the requests a check sends, retries included, against the night’s allowance', async () => {
    const editions = ['301', '302', '303'];
    const { run, paths } = setup(
      [{ itemKey: 'gr:5', libraryKey: 'isbn:9780000000005' }],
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
    const page = (path: string) => (path.startsWith('/book/show/') ? fixture('book-work-2767052.html') : null);
    const ownership = setup([{ itemKey: 'gr:1', libraryKey: 'gr:2' }], {}, page);
    ownership.store.saveMatch = () => Promise.reject(new Error('db gone'));
    await expect(ownership.run()).rejects.toThrow('db gone');
    const editions = setup([], {}, page, ['111']);
    editions.holdings.saveEditionLanguage = () => Promise.reject(new Error('db gone'));
    await expect(editions.run()).rejects.toThrow('db gone');
  });

  it('asks nothing for a recent miss, and stops the pass on a challenge', async () => {
    const quiet = setup([{ itemKey: 'gr:1', libraryKey: 'gr:2' }], {
      'gr:1': { goodreadsId: '1', checkedAt: new Date(NOW - 1000), workId: null },
      'gr:2': { goodreadsId: '2', checkedAt: new Date(NOW - 1000), workId: '9' },
    });
    expect(await quiet.run()).toBe(0);
    const blocked = setup([{ itemKey: 'gr:1', libraryKey: 'gr:2' }], {}, () => '<html><div id="challenge-container"></div></html>');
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

  let holdingsOfLastSetup: { checking: ReturnType<typeof vi.fn> } | null = null;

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
    const availability = vi.fn<(queries: BookRequestAvailabilityQuery[]) => Promise<BookRequestAvailability[]>>(() => Promise.resolve(answers));
    const service = new DiscoverItemsService(
      { entriesOfItems: () => Promise.resolve([]) } as unknown as DiscoverRepository,
      { all: () => Promise.resolve([]) } as unknown as DiscoverListsRepository,
      {
        findSnapshot: () => Promise.resolve(null),
        findRequests: () => Promise.resolve(new Map()),
        findIsbnRequests: (...[, isbns]: [number, string[]]) =>
          Promise.resolve(new Map(isbns.map((isbn) => [isbn, { ebook: { id: 70, status: 'declined' } }]))),
      } as unknown as GoodreadsRepository,
      { checkAvailability: availability } as unknown as BookRequestService,
      {
        findCardsByIds: (_: unknown, ids: number[]) => Promise.resolve(ids.filter((id) => visible.includes(id)).map((id) => ({ id }))),
        visibleBookTitles: (ids: number[]) => Promise.resolve(new Map(ids.filter((id) => visible.includes(id)).map((id) => [id, null]))),
      } as unknown as BookService,
      holdings as unknown as DiscoverHoldingsRepository,
    );
    holdingsOfLastSetup = holdings;
    return Object.assign(service, { availability });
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

  it('asks for books still checking with misses settled for as long as the pass waits before asking again', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-24T12:00:00.000Z'));
    try {
      await setup([certain(null)], new Map(), []).prepare(user, [hungerGames.item], 'all');
      expect(holdingsOfLastSetup!.checking).toHaveBeenCalledWith(
        ['2767052'],
        new Date(Date.parse('2026-12-24T12:00:00.000Z') - DISCOVER_OWNERSHIP.retryMissAfterMs),
      );
    } finally {
      vi.useRealTimers();
    }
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

  it('asks about a store book with no Goodreads book by its ISBN alone, so its requests show, closed ones too; a title-only winner is not asked about', async () => {
    const apple = discoverEntry({
      id: 2,
      goodreadsId: 't:abc',
      source: 'title',
      title: 'Fury Bound',
      authors: ['A. Writer'],
      frIsbn13: '9782017349563',
    });
    const winner = discoverEntry({ id: 3, goodreadsId: 't:def', source: 'title', title: 'A Winner' });
    const asked = { ...certain(null), existingRequestId: 77, existingRequestStatus: 'pending' } as BookRequestAvailability;
    const service = setup([certain(null), asked], new Map(), [9001]);
    const page = await service.prepare(user, [apple.item, winner.item], 'all');
    const queries = service.availability.mock.calls[0]![0];
    expect(queries).toHaveLength(2);
    expect(queries[0]).toMatchObject({ title: 'Fury Bound', author: 'A. Writer', isbn13: '9782017349563', providerKey: null, providerId: null });
    expect(page.toItem({ item: apple.item, entry: apple, rank: 1, movement: null })).toMatchObject({
      isbn13: '9782017349563',
      providerKey: null,
      requests: { ebook: { id: 70, status: 'declined' }, audiobook: { id: 77, status: 'pending' } },
    });
  });
});
