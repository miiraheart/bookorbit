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
  /** The tab of a title whose collection is not listed; null leaves such titles out. */
  tab: DiscoverGenreTab | null;
  /** Collections (lower case) sent to another tab, or left out with null: comics, practical books, pocket reissues. */
  collections?: Readonly<Record<string, DiscoverGenreTab | null>>;
}

const LIT = 'literary-fiction';
const CRIME = 'mystery-thriller';
const ESSAYS = 'nonfiction';

/**
 * French houses and the tab their books join, by collection where the house mixes genres. Every id was
 * read back from the site's publisher filter (the first 21 on 2026-12-12, the rest on 2026-12-18) and named the
 * right house.
 */
export const BNF_PUBLISHERS: readonly BnfPublisher[] = [
  {
    id: '33748',
    name: 'Gallimard',
    tab: null,
    collections: { blanche: LIT, 'du monde entier': LIT, 'série noire': CRIME, folio: LIT, 'folio policier': CRIME },
  },
  { id: '7858', name: 'Albin Michel', tab: LIT, collections: { koda: null, 'albin michel pratique': null } },
  { id: '13300', name: 'Flammarion', tab: LIT, collections: { atlas: null } },
  { id: '29655', name: 'Actes Sud', tab: LIT, collections: { 'actes noirs': CRIME, 'babel noir': CRIME, hélium: null, 'actes sud jeunesse': null } },
  {
    id: '831',
    name: 'Calmann-Levy',
    tab: LIT,
    collections: { 'suspense crime': CRIME, 'biographies, autobiographies': ESSAYS, 'calmann-lévy graphic': null },
  },
  {
    id: '14037',
    name: 'Robert Laffont',
    tab: LIT,
    collections: { 'ailleurs et demain': 'science-fiction', 'la bête noire': CRIME, 'robert laffont jeunesse': null },
  },
  {
    id: '7244',
    name: 'Seuil',
    tab: LIT,
    collections: { 'points policier': CRIME, 'points histoire': ESSAYS, 'seuil beaux livres': null, 'points poésie': null },
  },
  {
    id: '1272',
    name: 'Payot et Rivages',
    tab: null,
    collections: {
      'petite bibliothèque payot': ESSAYS,
      'essais payot': ESSAYS,
      payot: ESSAYS,
      'rivages noir': CRIME,
      'rivages-littérature française': LIT,
      'rivages littérature étrangère': LIT,
    },
  },
  { id: '2024', name: 'Sonatine', tab: CRIME },
  { id: '14132', name: 'Fleuve', tab: CRIME },
  { id: '15693', name: 'Bragelonne', tab: 'fantasy', collections: { 'les grands anciens': 'horror', steampunk: 'science-fiction' } },
  { id: '45604', name: 'Mnemos', tab: 'fantasy' },
  { id: '7559', name: "L'Atalante", tab: 'science-fiction', collections: { neptune: CRIME } },
  {
    id: '5300',
    name: "J'ai lu",
    tab: null,
    collections: {
      fantasy: 'fantasy',
      'semi-poche imaginaire': 'fantasy',
      'aventures et passions': 'romance',
      'semi poche sentimental': 'romance',
      'nora roberts': 'romance',
    },
  },
  { id: '18084', name: 'Harlequin', tab: 'romance' },
  { id: '45674', name: 'Hugo Roman', tab: 'romance', collections: { impact: null } },
  { id: '33745', name: 'HLAB', tab: 'romance', collections: { 'yra romantasy': 'young-adult' } },
  {
    id: '18085',
    name: 'HarperCollins France',
    tab: null,
    collections: {
      'harpercollins poche romance': 'romance',
      '&h': 'romance',
      'harpercollins noir': CRIME,
      'harpercollins poche noir': CRIME,
      harpercollins: LIT,
      'harpercollins poche roman': LIT,
      'harpercollins traversée': LIT,
    },
  },
  {
    id: '14135',
    name: 'Pocket',
    tab: null,
    collections: {
      romance: 'romance',
      thriller: CRIME,
      'roman contemporain': LIT,
      horreur: 'horror',
      'science-fiction': 'science-fiction',
      fantasy: 'fantasy',
    },
  },
  { id: '1948', name: 'Le Livre de Poche', tab: null, collections: { 'policiers & thrillers': CRIME, littérature: LIT, imaginaire: 'fantasy' } },
  { id: '1501', name: 'Le Masque', tab: CRIME },
  {
    id: '1495',
    name: 'Le Masque / JC Lattes',
    tab: LIT,
    collections: { thrillers: CRIME, bestial: CRIME, 'essais et documents': ESSAYS, récit: ESSAYS },
  },
  { id: '13092', name: 'Presses de la Cite', tab: null, collections: { 'presses de la cité noir': CRIME, 'terres de france': LIT } },
  {
    id: '5315',
    name: 'Denoel',
    tab: null,
    collections: { 'sueurs froides': CRIME, 'romans français': LIT, "et d'ailleurs": LIT, "lunes d'encre": 'science-fiction' },
  },
  { id: '5042', name: 'Belfond', tab: null, collections: { 'belfond noir': CRIME } },
  { id: '2243', name: 'Rouergue', tab: null, collections: { 'rouergue noir': CRIME, 'la brune': LIT } },
  { id: '4347', name: 'Toucan', tab: CRIME },
  { id: '3385', name: 'Grasset', tab: LIT },
  { id: '654', name: 'Stock', tab: LIT },
  { id: '14033', name: 'Julliard', tab: LIT },
  { id: '4619', name: 'Minuit', tab: LIT },
  { id: '17', name: 'Verdier', tab: LIT },
  { id: '281', name: 'Sabine Wespieser', tab: LIT },
  { id: '194', name: 'Philippe Rey', tab: LIT },
  { id: '315', name: 'Zulma', tab: LIT },
  { id: '10757', name: 'Christian Bourgois', tab: LIT },
  { id: '5667', name: 'Mercure de France', tab: LIT },
  { id: '13', name: 'Le Dilettante', tab: LIT },
  { id: '1399', name: 'Le Tripode', tab: LIT },
  { id: '10', name: "Heloise d'Ormesson", tab: LIT },
  { id: '30', name: 'Liana Levi', tab: LIT },
  { id: '90', name: 'Metailie', tab: LIT },
  { id: '14047', name: 'La Decouverte', tab: ESSAYS },
  { id: '786', name: 'Tallandier', tab: ESSAYS },
  { id: '14189', name: 'Odile Jacob', tab: ESSAYS },
];

/**
 * Its own slow slot, one session a run: the "Paru" filter, latest day first, for eight publishers, at most two
 * pages each while still inside the 60 days; then the "A paraitre" filter sorted soonest first, one page each.
 * 30 s apart, plus the slow slot's few Goodreads lookups. A publisher read in the last three and a half days waits.
 */
const PUBLISHERS_PER_RUN = 8;
const PAGES_PER_PUBLISHER = 2;

/** The session page, the "Paru" filter, each publisher's pages, the "A paraitre" filter and its sort, one page each. */
export const BNF_REQUESTS_PER_RUN = 1 + 1 + PUBLISHERS_PER_RUN * PAGES_PER_PUBLISHER + 2 + PUBLISHERS_PER_RUN;

/** The site's publication filter values: out already, or still to come. */
export const BNF_PARUTION = { out: 'Paru', coming: 'À paraître' } as const;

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

export const bnfFilterPath = (session: string, category: 'EDITEUR' | 'PARUTION', value: string) =>
  `/accueil;jsessionid=${session}?${new URLSearchParams({ action: 'ADD_FILTER', category, refineValue: value, modeAffichage: 'gridMode', onRebondBySearch: 'true' })}`;

/** 0 sorts by publication day soonest first, 1 latest first (the site's default). */
export const bnfSortPath = (session: string, sortIndex: 0 | 1) =>
  `/accueil;jsessionid=${session}?${new URLSearchParams({ action: 'SORT_SUBMIT', sortIndex: String(sortIndex), modeAffichage: 'gridMode', onRebondBySearch: 'true' })}`;

export const bnfSearchPath = (session: string, publisher: Pick<BnfPublisher, 'id'>) => bnfFilterPath(session, 'EDITEUR', publisher.id);

export const bnfPagePath = (session: string, page: number) =>
  `/accueil;jsessionid=${session}?${new URLSearchParams({ action: 'CHG_PAGE', page: String(page), modeAffichage: 'gridMode' })}`;
