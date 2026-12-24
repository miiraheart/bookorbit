import { readFileSync } from 'fs';
import { join } from 'path';

import { describe, expect, it } from 'vitest';

import {
  BNF_FEED_KEYS,
  BNF_LIMITS,
  BNF_ORIGIN,
  BNF_PARUTION,
  BNF_PUBLISHERS,
  BNF_REQUESTS_PER_RUN,
  bnfCacheKey,
  bnfPagePath,
  bnfSearchPath,
} from './discover-bnf.config';
import { bnfFeeds, bnfTab, openBnfSession, readBnfPublisher, refreshBnfPublishers } from './discover-bnf-feeds';
import type { DiscoverFetcher } from './discover-fetcher';
import { DiscoverFrenchPass } from './discover-french-pass';
import { DiscoverPace } from './discover-pace';
import { DAY, NOW as REFRESH_NOW, setup as refreshSetup } from './discover-refresh.test-helpers';
import { SLOW_SOURCES } from './discover-noosfere.config';
import { sourceStopKey } from './discover-source-stops';
import { TitleMatcher, type StoredMatch } from './discover-title-matcher';
import { bnfCoverUrl, parseBnfResults, parseBnfSessionId, type BnfRelease } from './parsers/bnf.parser';

const NOW = new Date('2026-12-12T03:30:00Z');
const page = (name: string) => readFileSync(join(__dirname, 'test-fixtures', name), 'utf8');
const SESSION = '831970E8CCBC9742945333DD4FAE2BD8';
const EMPTY = `<a href="/accueil;jsessionid=${SESSION}">x</a>\n<script>\n var session = {"NouveautesEditeursUserSession":{"lastSearch":{"livresToDetail":{"livreModel":[],"numFound":0}}}};\n</script>\n`;
const publisher = (id: string) => BNF_PUBLISHERS.find((entry) => entry.id === id)!;

/** Gallimard answers its two fixture pages, Albin Michel its own, every other house nothing. */
function site(path: string, last: { id: string }): string | null {
  if (path.startsWith('/book/auto_complete')) return '[]';
  if (path === '/accueil') return page('bnf-gallimard-p1.html');
  const query = new URLSearchParams(path.split('?')[1]);
  if (query.get('category') === 'PARUTION' || query.get('action') === 'SORT_SUBMIT') return EMPTY;
  const id = query.get('refineValue');
  if (id) last.id = id;
  const second = path.includes('action=CHG_PAGE');
  if (last.id === '33748') return page(second ? 'bnf-gallimard-p2.html' : 'bnf-gallimard-p1.html');
  if (last.id === '7858' && !second) return page('bnf-albin-michel.html');
  return EMPTY;
}

function setup(serve?: (path: string) => string | null | Error) {
  const last = { id: '' };
  const answerFor = serve ?? ((path: string) => site(path, last));
  const paths: string[] = [];
  const sources = new Map<string, unknown>();
  const known = new Map<string, StoredMatch>();
  const fetcher = {
    requests: 0,
    page: (path: string) => {
      paths.push(path);
      const answer = answerFor(path);
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    },
  } as unknown as DiscoverFetcher;
  const cache = {
    sources: (keys: readonly string[]) => Promise.resolve(new Map(keys.filter((key) => sources.has(key)).map((key) => [key, sources.get(key)]))),
    saveSource: (key: string, data: unknown) => {
      sources.set(key, data);
      return Promise.resolve();
    },
  };
  const store = {
    matches: () => Promise.resolve(known),
    saveMatch: (key: string, goodreadsId: string | null, now: Date) => {
      known.set(key, { goodreadsId, checkedAt: now });
      return Promise.resolve();
    },
  };
  return { fetcher, cache, sources, paths, matcher: new TitleMatcher(fetcher, store, () => NOW.getTime(), 4) };
}

describe('BnF Nouveautes Editeurs', () => {
  it('reads the session id and the announcements the page embeds, with ISBN, day, publisher, collection and cover', () => {
    expect(parseBnfSessionId(page('bnf-gallimard-p1.html'))).toBe(SESSION);
    expect(parseBnfSessionId('<html></html>')).toBeNull();
    const results = parseBnfResults(page('bnf-gallimard-p1.html'))!;
    expect(results.total).toBe(276);
    expect(results.books).toHaveLength(20);
    expect(results.books[0]).toEqual({
      isbn13: '9782073063601',
      title: 'Three Shattered Souls',
      author: 'Mai Corland',
      publisher: 'Éditions Gallimard',
      coverUrl: bnfCoverUrl('1350723'),
      publishedDate: '2027-01-21',
      collection: 'OLYMPE',
      youth: false,
      reissue: false,
    });
    expect(results.books[0].coverUrl).toBe(
      'https://nouveautes-editeurs.bnf.fr/image.html?app=NE&idImage=1350723&maxlargeur=200&maxhauteur=360&couverture=1&type=thumbnaildetail&typeDoc=4',
    );
    expect(parseBnfResults('<html><body>Erreur</body></html>')).toBeNull();
  });

  it("keeps adult titles in the publisher's tab, and for Gallimard only its fiction collections", () => {
    const albin = parseBnfResults(page('bnf-albin-michel.html'))!.books;
    const vampires = albin.find((book) => book.title === 'Les Vampires')!;
    expect(vampires.youth).toBe(true);
    expect(bnfTab(publisher('7858'), vampires)).toBeNull();
    expect(bnfTab(publisher('7858'), albin[0])).toBe('literary-fiction');
    expect(
      bnfTab(
        publisher('7858'),
        albin.find((book) => book.collection === 'Koda')!,
      ),
    ).toBeNull();
    const of = (collection: string | null): BnfRelease => ({ ...albin[0], collection });
    expect(bnfTab(publisher('831'), of('Suspense Crime'))).toBe('mystery-thriller');
    expect(bnfTab(publisher('831'), of('Littérature Française'))).toBe('literary-fiction');
    expect(bnfTab(publisher('15693'), of('Les Grands Anciens'))).toBe('horror');
    expect(bnfTab(publisher('5300'), of('Littérature générale'))).toBeNull();
    expect(bnfTab(publisher('5300'), of('Aventures et passions'))).toBe('romance');
    expect(bnfTab(publisher('1272'), of('Rivages Noir'))).toBe('mystery-thriller');
    expect(bnfTab(publisher('14047'), of(null))).toBe('nonfiction');
    expect(bnfTab(publisher('18085'), of('HarperCollins Noir'))).toBe('mystery-thriller');
    expect(bnfTab(publisher('18085'), of('&H'))).toBe('romance');
    expect(bnfTab(publisher('14135'), of('Romance'))).toBe('romance');
    expect(bnfTab(publisher('14135'), of('Pocket Jeunesse'))).toBeNull();
    expect(bnfTab(publisher('45674'), of('Impact'))).toBeNull();
    expect(bnfTab(publisher('33745'), of('YRA Romantasy'))).toBe('young-adult');
    expect(bnfTab(publisher('1948'), of('Imaginaire'))).toBe('fantasy');
    expect(bnfTab(publisher('33748'), of('Folio Policier'))).toBe('mystery-thriller');
    expect(bnfTab(publisher('3385'), of(null))).toBe('literary-fiction');
    const gallimard = parseBnfResults(page('bnf-gallimard-p1.html'))!.books;
    expect(gallimard.slice(0, 6).map((book) => bnfTab(publisher('33748'), book))).toEqual([
      null,
      'literary-fiction',
      'literary-fiction',
      null,
      'literary-fiction',
      'literary-fiction',
    ]);
  });

  it('opens a session, filters by publisher, and reads page 2 only while page 1 stays inside the 60 days', async () => {
    const { fetcher, paths } = setup();
    expect(await openBnfSession(fetcher)).toBe(SESSION);
    const books = await readBnfPublisher(fetcher, SESSION, publisher('33748'), NOW.getTime());
    expect(paths).toEqual(['/accueil', bnfSearchPath(SESSION, publisher('33748')), bnfPagePath(SESSION, 2)]);
    expect(paths[1]).toBe(
      `/accueil;jsessionid=${SESSION}?action=ADD_FILTER&category=EDITEUR&refineValue=33748&modeAffichage=gridMode&onRebondBySearch=true`,
    );
    expect(books).toHaveLength(40);
    const later = setup();
    await readBnfPublisher(later.fetcher, SESSION, publisher('33748'), Date.parse('2027-01-20T00:00:00Z'));
    expect(later.paths).toHaveLength(1);
  });

  it('refuses a home page with no session and a results page with no embedded list', async () => {
    const noSession = setup(() => '<html></html>');
    await expect(openBnfSession(noSession.fetcher)).rejects.toThrow('no BnF session id');
    const broken = setup((path) => (path === '/accueil' ? page('bnf-gallimard-p1.html') : '<html>Erreur</html>'));
    await expect(readBnfPublisher(broken.fetcher, SESSION, publisher('33748'), NOW.getTime())).rejects.toThrow('no BnF results page for Gallimard');
  });

  it('reads eight stale publishers a run in one session, out then coming, within its budget, then the next eight', async () => {
    const { fetcher, cache, sources, paths, matcher } = setup();
    await refreshBnfPublishers(fetcher, cache, NOW);
    expect(paths.length).toBeLessThanOrEqual(BNF_REQUESTS_PER_RUN);
    expect(paths.filter((path) => path === '/accueil')).toHaveLength(1);
    const steps = paths.map((path) => {
      const query = new URLSearchParams(path.split('?')[1]);
      return query.get('category') === 'PARUTION'
        ? query.get('refineValue')
        : query.get('action') === 'SORT_SUBMIT'
          ? `sort ${query.get('sortIndex')}`
          : null;
    });
    expect(steps.filter(Boolean)).toEqual([BNF_PARUTION.out, BNF_PARUTION.coming, 'sort 0']);
    const perRun = BNF_LIMITS.publishersPerRun;
    expect(perRun).toBe(8);
    expect([...sources.keys()]).toEqual(BNF_PUBLISHERS.slice(0, perRun).map(bnfCacheKey));
    paths.length = 0;
    const next = BNF_PUBLISHERS.slice(perRun, perRun * 2).map((entry) => entry.id);
    await refreshBnfPublishers(fetcher, cache, NOW);
    expect(
      paths.filter((path) => path.includes('category=EDITEUR')).map((path) => new URLSearchParams(path.split('?')[1]).get('refineValue')),
    ).toEqual([...next, ...next]);
    const { recent, soon } = await bnfFeeds(cache, matcher, NOW);
    expect(soon).toMatchObject({ feedKey: BNF_FEED_KEYS.soon, shelf: 'soon', language: 'fr', minBooks: 0 });
    expect(soon.entries.map((entry) => [entry.book.title, entry.tab, entry.rank])).toEqual([
      ['Les filles du Citron', 'literary-fiction', 1],
      ["Au loin s'en vont les braves", 'literary-fiction', 2],
    ]);
    expect(recent).toMatchObject({ feedKey: BNF_FEED_KEYS.recent, shelf: 'new', language: 'fr' });
    const titles = recent.entries.map((entry) => entry.book.title);
    expect(titles.slice(0, 2)).toEqual(['Correspondance', "Le Christ s'est arrêté à Eboli"]);
    expect(titles).not.toContain('Les Vampires');
    expect(titles).not.toContain('Le Neveu de Steve Jobs');
    expect(titles).toContain('Le Journal spirituel du pape François');
    expect(soon.entries[0].book).toMatchObject({ releaseDate: '2027-01-07', publisher: 'Éditions Gallimard' });
  });

  it("keeps a publisher's earlier announcements when its page fails, and still saves every other one", async () => {
    const last = { id: '' };
    const { fetcher, cache, sources } = setup((path) => {
      const id = new URLSearchParams(path.split('?')[1]).get('refineValue');
      if (id) last.id = id;
      if (last.id === '7858' && !path.includes('PARUTION') && !path.includes('SORT_SUBMIT')) return null;
      return site(path, last);
    });
    sources.set(bnfCacheKey({ id: '7858' }), { fetchedAt: '', books: [{ title: 'Kept' }] });
    await refreshBnfPublishers(fetcher, cache, NOW);
    const perRun = BNF_LIMITS.publishersPerRun;
    expect([...sources.keys()]).toEqual(expect.arrayContaining(BNF_PUBLISHERS.slice(0, perRun).map(bnfCacheKey)));
    expect(sources.get(bnfCacheKey({ id: '7858' }))).toMatchObject({ fetchedAt: NOW.toISOString(), books: [{ title: 'Kept' }] });
    expect((sources.get(bnfCacheKey({ id: '33748' })) as { books: unknown[] }).books.length).toBeGreaterThan(0);
  });

  it('reads what came out under the "Paru" filter latest first, and what comes next under "A paraitre" soonest first', () => {
    const out = parseBnfResults(page('bnf-harlequin-paru.html'))!;
    expect(out.total).toBe(213);
    expect(out.books.every((book) => book.publishedDate === '2026-12-01')).toBe(true);
    expect(out.books.map((book) => bnfTab(publisher('18084'), book))).toEqual(out.books.map(() => 'romance'));
    const coming = parseBnfResults(page('bnf-flammarion-coming.html'))!;
    expect(coming.total).toBe(11);
    const days = coming.books.map((book) => book.publishedDate);
    expect(days[0]).toBe('2027-01-06');
    expect(days).toEqual([...days].sort());
    expect(coming.books.filter((book) => bnfTab(publisher('13300'), book)).length).toBe(9);
  });

  it('stops itself for a day on any error from the site, then sends nothing', async () => {
    const { fetcher, cache, sources, paths, matcher } = setup(() => new Error('socket hang up'));
    const pass = new DiscoverFrenchPass(
      fetcher,
      matcher,
      cache,
      () => Promise.resolve(true),
      () => NOW.getTime(),
    );
    await pass.bnf(NOW);
    expect(sources.get(sourceStopKey('bnf-nouveautes'))).toMatchObject({ reason: 'socket hang up' });
    paths.length = 0;
    await pass.bnf(NOW);
    expect(paths).toEqual([]);
  });

  function bnfSite() {
    const last = { id: '' };
    return (url: string) => {
      if (!url.startsWith(BNF_ORIGIN.base)) return null;
      const body = site(url.slice(BNF_ORIGIN.base.length), last);
      return body === null ? null : { status: 200, body };
    };
  }

  it('is read in the slow slot on its own budget, 30 s apart, and fills the BnF shelves', async () => {
    const run = refreshSetup({ override: bnfSite() });
    const start = run.clock();
    await run.service.slowPass();
    const asked = run.paths.filter((path) => path.startsWith(BNF_ORIGIN.base));
    expect(asked[0]).toBe(`${BNF_ORIGIN.base}/accueil`);
    expect(asked.length).toBeLessThanOrEqual(BNF_REQUESTS_PER_RUN);
    expect(run.clock() - start).toBeGreaterThanOrEqual((asked.length - 1) * 30_000);
    const soon = run.replaced.find((feed) => feed.feedKey === BNF_FEED_KEYS.soon);
    expect(soon?.entries.map((entry) => entry.book.title)).toEqual(['Les filles du Citron', "Au loin s'en vont les braves"]);
    expect(run.replaced.find((feed) => feed.feedKey === BNF_FEED_KEYS.recent)?.entries.length).toBeGreaterThan(5);
  }, 60_000);

  it('is read while Goodreads is paused: its books are kept unmatched and nothing is asked of Goodreads', async () => {
    const pace = new DiscoverPace();
    pace.pause(REFRESH_NOW + DAY);
    const run = refreshSetup({ override: bnfSite(), pace });
    await run.service.slowPass();
    expect(run.paths.filter((path) => path.startsWith(BNF_ORIGIN.base)).length).toBeGreaterThan(0);
    expect(run.paths.some((path) => path.includes('/book/auto_complete'))).toBe(false);
    expect(run.replaced.find((feed) => feed.feedKey === BNF_FEED_KEYS.soon)?.entries.map((entry) => entry.book.title)).toEqual([
      'Les filles du Citron',
      "Au loin s'en vont les braves",
    ]);
  }, 60_000);

  it('does not share a request budget with nooSFere and Livraddict in the slow slot', async () => {
    const run = refreshSetup({ override: bnfSite(), sources: { disabled: [] } });
    await run.service.slowPass();
    const slow = run.paths.filter((path) => path.includes('noosfere.org') || path.includes('livraddict.com'));
    const bnf = run.paths.filter((path) => path.startsWith(BNF_ORIGIN.base));
    expect(slow.length).toBeGreaterThan(0);
    expect(slow.length).toBeLessThanOrEqual(SLOW_SOURCES.politeness.maxRequestsPerRun);
    expect(bnf.length).toBeGreaterThan(0);
    expect(bnf.length).toBeLessThanOrEqual(BNF_REQUESTS_PER_RUN);
    expect(run.replaced.some((feed) => feed.feedKey === BNF_FEED_KEYS.soon)).toBe(true);
  }, 60_000);
});
