import type { DiscoverGenreTab } from '@bookorbit/types';

import { JURIED_PRIZES, type JuriedPrize } from './discover.config';
import { prizeFeedKey } from './discover-feeds';

const IMAGINAIRE: readonly DiscoverGenreTab[] = ['science-fiction', 'fantasy'];
const YOUNG: readonly DiscoverGenreTab[] = ['young-adult'];

/**
 * French genre prizes Goodreads lists (ids from its award sitemap, pages probed 2026-12-11). Prizes
 * Goodreads stopped listing keep their newest winners, shown with their own years.
 */
export const FRENCH_GENRE_PRIZES: readonly JuriedPrize[] = [
  {
    key: 'grand-prix-imaginaire',
    path: '/award/show/3349-grand-prix-de-l-imaginaire',
    name: "Grand Prix de l'Imaginaire",
    language: 'fr',
    tabs: IMAGINAIRE,
    category: /^Grand Prix de l'Imaginaire for Roman (francophone|étranger)$/i,
    sections: [{ category: /^Grand Prix de l'Imaginaire for Roman (francophone|étranger) pour la jeunesse$/i, tabs: YOUNG, label: 'jeunesse' }],
  },
  {
    key: 'rosny-aine',
    path: '/award/show/5519-prix-rosny-a-n',
    name: 'Prix Rosny-Aîné',
    language: 'fr',
    tabs: ['science-fiction'],
    category: /^Prix Rosny-Aîné( for Roman)?$/i,
  },
  {
    key: 'elbakin',
    path: '/award/show/25151-prix-elbakin-net',
    name: 'Prix Elbakin.net',
    language: 'fr',
    tabs: ['fantasy'],
    category: /^Prix Elbakin\.net for Meilleur roman fantasy (francophone|français|traduit)$/i,
    sections: [
      { category: /^Prix Elbakin\.net for Meilleur roman fantasy (francophone|français|traduit) jeunesse$/i, tabs: YOUNG, label: 'jeunesse' },
    ],
    keepNewest: 10,
  },
  {
    key: 'grand-prix-policiere',
    path: '/award/show/195-grand-prix-de-litt-rature-polici-re',
    name: 'Grand Prix de Littérature Policière',
    language: 'fr',
    tabs: ['mystery-thriller'],
    category: /^Grand Prix de Littérature Policière for Romans (français|étrangers)$/i,
  },
  {
    key: 'landerneau-polar',
    path: '/award/show/14267-prix-landerneau',
    name: 'Prix Landerneau Polar',
    language: 'fr',
    tabs: ['mystery-thriller'],
    category: /^Prix Landerneau for Prix Landerneau Polar$/i,
    keepNewest: 5,
  },
  {
    key: 'masterton',
    path: '/award/show/10218-prix-masterton',
    name: 'Prix Masterton',
    language: 'fr',
    tabs: ['horror'],
    category: /^Prix Masterton for Roman (traduit|francophone)$/i,
    keepNewest: 10,
  },
  {
    key: 'bob-morane',
    path: '/award/show/6716-prix-bob-morane',
    name: 'Prix Bob Morane',
    language: 'fr',
    tabs: ['horror', 'fantasy'],
    category: /^Prix Bob Morane for roman (francophone|traduit)$/i,
    keepNewest: 10,
  },
  {
    key: 'medicis-essai',
    path: '/award/show/40930-prix-m-dicis-essai',
    name: 'Prix Médicis essai',
    language: 'fr',
    tabs: ['nonfiction'],
    category: /^Prix Médicis essai$/i,
  },
];

/** Every prize read from Goodreads award pages: the v1 prizes, then the French genre prizes. */
export const ALL_PRIZES: readonly JuriedPrize[] = [...JURIED_PRIZES, ...FRENCH_GENRE_PRIZES];

/** How a Wikipedia page writes one winner line. */
export type WikiLineFormat = 'year-author-title' | 'year-title-by-author' | 'category-title-author';

export interface WikiPrizeSection {
  /** The heading the winners sit under; for `category-title-author`, the yearly heading with the year captured. */
  heading: RegExp;
  /** For `category-title-author`: the category prefix kept, e.g. "5e/4e". */
  category?: RegExp;
  tabs: readonly DiscoverGenreTab[];
  label: string | null;
}

/** A French prize Goodreads does not list (or barely): its winners come from its French Wikipedia page. */
export interface WikiPrize {
  key: string;
  /** A `/wiki/` page on fr.wikipedia.org. */
  path: string;
  name: string;
  format: WikiLineFormat;
  sections: readonly WikiPrizeSection[];
}

export const WIKI_PRIZES: readonly WikiPrize[] = [
  {
    key: 'utopiales',
    path: '/wiki/Prix_Utopiales',
    name: 'Prix Utopiales',
    format: 'year-author-title',
    sections: [
      { heading: /^Roman$/i, tabs: ['science-fiction'], label: null },
      { heading: /^Roman pour la jeunesse$/i, tabs: YOUNG, label: 'jeunesse' },
    ],
  },
  {
    key: 'imaginales',
    path: '/wiki/Prix_Imaginales',
    name: 'Prix Imaginales',
    format: 'year-title-by-author',
    sections: [
      { heading: /^Meilleur roman francophone$/i, tabs: ['fantasy'], label: 'roman francophone' },
      { heading: /^Meilleur roman étranger$/i, tabs: ['fantasy'], label: 'roman étranger' },
      { heading: /^Meilleure œuvre pour la jeunesse$/i, tabs: YOUNG, label: 'jeunesse' },
    ],
  },
  {
    key: 'quais-du-polar',
    path: '/wiki/Quais_du_polar',
    name: 'Prix des lecteurs Quais du Polar',
    format: 'year-author-title',
    sections: [
      { heading: /^Palmarès Prix des lecteurs/i, tabs: ['mystery-thriller'], label: null },
      { heading: /^Palmarès Prix Jeunesse/i, tabs: YOUNG, label: 'jeunesse' },
    ],
  },
  {
    key: 'incorruptibles',
    path: '/wiki/Prix_des_Incorruptibles',
    name: 'Prix des Incorruptibles',
    format: 'category-title-author',
    sections: [{ heading: /^Lauréats (\d{4})$/i, category: /^(5e\/4e|3e\/Lycée)$/i, tabs: YOUNG, label: null }],
  },
];

export const wikiFeedKey = (prize: Pick<WikiPrize, 'key'>) => `wp:award:${prize.key}`;

/** Matching winners to Goodreads books: lookups per run, and how long a miss waits before it is tried again. */
export const DISCOVER_MATCHING = {
  lookupsPerRun: 25,
  /**
   * On a nightly pass (not a full one), a few more lookups: Apple's top 10s go first, so their ratings come soon.
   * Held to what keeps the worst night, book checks included, under 200 Goodreads requests.
   */
  lookupsPerNight: 28,
  retryMissAfterMs: 30 * 24 * 60 * 60 * 1000,
} as const;

/** Every feed of French prize winners: the French prizes Goodreads lists, and those read from Wikipedia. */
export const FRENCH_PRIZE_FEED_KEYS: ReadonlySet<string> = new Set([
  ...ALL_PRIZES.filter((prize) => prize.language === 'fr').map(prizeFeedKey),
  ...WIKI_PRIZES.map(wikiFeedKey),
]);
