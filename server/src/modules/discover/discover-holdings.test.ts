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
  ) {
    const paths: string[] = [];
    const saved: unknown[][] = [];
    const fetcher = {
      page: (path: string) => {
        paths.push(path);
        return Promise.resolve(answer(path));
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
    return { run: (budget = 30) => settleOwnership(fetcher, holdings, store, NOW, budget), paths, saved, holdings };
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

  it('checks first the edition language of books a French prize lists, then the pairs, within the allowance', async () => {
    const { run, paths, saved, holdings } = setup(
      [{ itemKey: 'gr:2767052', libraryKey: 'gr:18626858' }],
      {},
      (path) => (path === '/book/show/111' ? fixture('book-work-2767052.html') : null),
      ['111', '222'],
    );
    expect(await run(3)).toBe(3);
    expect(paths).toEqual(['/book/show/111', '/book/show/222', '/book/show/2767052']);
    expect((holdings as unknown as { languages: [string, string][] }).languages).toEqual([
      ['111', 'english'],
      ['222', ''],
    ]);
    expect(saved[0]).toEqual(['gr:111', '111', 'now', '2792775']);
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

  function setup(answers: BookRequestAvailability[], sameWork: Map<string, number[]>, visible: number[], pending: string[] = []) {
    const holdings = {
      sameWork: vi.fn(() => Promise.resolve(sameWork)),
      checking: vi.fn(() => Promise.resolve(new Set(pending))),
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
    const pending = setup([certain(null, 4255), certain(null, 4255)], new Map(), [6121, 4255], ['2767052']);
    const page = await pending.prepare(user, [hungerGames.item], 'all');
    expect(page.toItem(pick)).toMatchObject({ bookIds: [], holdings: null, checking: true });
    expect(page.cards).toEqual([]);
    const settled = setup([certain(null, 4255), certain(null, 4255)], new Map(), [6121, 4255]);
    expect((await settled.prepare(user, [hungerGames.item], 'all')).toItem(pick)).toMatchObject({ bookIds: [], checking: false });
  });

  it('keeps a copy the request module is certain of, and leaves out the copies this user cannot see', async () => {
    const service = setup([certain(null), certain(9001)], new Map([['2767052', [6121]]]), [9001]);
    const item = (await service.prepare(user, [hungerGames.item], 'all')).toItem(pick);
    expect(item).toMatchObject({ bookIds: [9001], holdings: { formats: ['M4B'], ebook: false, audiobook: true } });
  });
});
