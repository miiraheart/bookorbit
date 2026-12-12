import type { DiscoverGenreTab } from '@bookorbit/types';

import type { DiscoverOrigin } from './discover.config';
import { SLOW_SOURCES } from './discover-noosfere.config';

/** Nouveautes Editeurs, where French publishers announce their books up to six months ahead for the legal deposit. */
export const BNF_ORIGIN: DiscoverOrigin = {
  base: 'https://nouveautes-editeurs.bnf.fr',
  hosts: ['nouveautes-editeurs.bnf.fr'],
  acceptLanguage: 'fr-FR,fr;q=0.9,en;q=0.8',
};

export const BNF_FEED_KEYS = { recent: 'bn:new', soon: 'bn:soon' } as const;

export interface BnfPublisher {
  /** The site's publisher id, as its publisher filter sends it. */
  id: string;
  name: string;
  tab: DiscoverGenreTab;
  /** Only these collections count, each in its tab; every adult title counts when absent. */
  collections?: Readonly<Record<string, DiscoverGenreTab>>;
  /** Collections left out of a house read whole: comics, practical books. */
  skip?: readonly string[];
}

/** Adult fiction houses and the tab their books join. Ids read from the site's publisher lookup (2026-12-12). */
export const BNF_PUBLISHERS: readonly BnfPublisher[] = [
  {
    id: '33748',
    name: 'Gallimard',
    tab: 'literary-fiction',
    collections: { blanche: 'literary-fiction', 'du monde entier': 'literary-fiction', 'série noire': 'mystery-thriller' },
  },
  { id: '7858', name: 'Albin Michel', tab: 'literary-fiction', skip: ['koda', 'albin michel pratique'] },
  { id: '13300', name: 'Flammarion', tab: 'literary-fiction' },
  { id: '29655', name: 'Actes Sud', tab: 'literary-fiction' },
  { id: '831', name: 'Calmann-Levy', tab: 'literary-fiction' },
  { id: '14037', name: 'Robert Laffont', tab: 'literary-fiction' },
  { id: '2024', name: 'Sonatine', tab: 'mystery-thriller' },
  { id: '14132', name: 'Fleuve', tab: 'mystery-thriller' },
  { id: '15693', name: 'Bragelonne', tab: 'fantasy' },
  { id: '18084', name: 'Harlequin', tab: 'romance' },
];

const PUBLISHERS_PER_RUN = 3;
const PAGES_PER_PUBLISHER = 2;

export const BNF_REQUESTS_PER_RUN = PUBLISHERS_PER_RUN * (1 + PAGES_PER_PUBLISHER);

/**
 * Its own slow slot: three publishers a run, each a session page and at most two result pages, 30 s
 * apart, plus the slow slot's few Goodreads lookups. A publisher read in the last three and a half days waits.
 */
export const BNF_LIMITS = {
  publishersPerRun: PUBLISHERS_PER_RUN,
  pagesPerPublisher: PAGES_PER_PUBLISHER,
  freshDays: 3.5,
  maxAgeDays: 60,
  maxAheadDays: 183,
  politeness: { spacingMs: 30_000, maxRequestsPerRun: BNF_REQUESTS_PER_RUN + SLOW_SOURCES.lookups },
} as const;

export const bnfCacheKey = (publisher: Pick<BnfPublisher, 'id'>) => `bnf:pub:${publisher.id}`;

/** The home page opens a session; its links carry the session id. */
export const BNF_HOME_PATH = '/accueil';

export const bnfSearchPath = (session: string, publisher: Pick<BnfPublisher, 'id'>) =>
  `/accueil;jsessionid=${session}?${new URLSearchParams({ action: 'ADD_FILTER', category: 'EDITEUR', refineValue: publisher.id, modeAffichage: 'gridMode', onRebondBySearch: 'true' })}`;

export const bnfPagePath = (session: string, page: number) =>
  `/accueil;jsessionid=${session}?${new URLSearchParams({ action: 'CHG_PAGE', page: String(page), modeAffichage: 'gridMode' })}`;
