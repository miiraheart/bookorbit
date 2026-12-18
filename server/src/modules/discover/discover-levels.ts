import { CEFR_LEVELS, CEFR_OFFERED_LEVELS, type CefrLevel, type DiscoverGenreTab, type DiscoverLevelSettings } from '@bookorbit/types';

export const DEFAULT_LEVELS: DiscoverLevelSettings = { min: 'B1', max: 'B2', maxUnknownPerPage: null };

/** The measuring script's genres, to Discover tabs. */
export const LEVEL_GENRE_TABS: Readonly<Record<string, readonly DiscoverGenreTab[]>> = {
  polar: ['mystery-thriller'],
  thriller_psy: ['mystery-thriller'],
  horreur: ['horror'],
  sorcieres_fantastique: ['fantasy', 'horror'],
  fantasy_epique: ['fantasy'],
  sf: ['science-fiction'],
  historique: ['historical-fiction'],
  romance: ['romance'],
  humour: ['literary-fiction'],
  guerre_survie: ['historical-fiction'],
};

export const levelIndex = (level: CefrLevel) => CEFR_LEVELS.indexOf(level);

export function isCefr(value: unknown): value is CefrLevel {
  return typeof value === 'string' && (CEFR_LEVELS as readonly string[]).includes(value);
}

/** A level she may choose: B1 and above, never A1 or A2. */
export function isOfferedLevel(value: unknown): value is CefrLevel {
  return isCefr(value) && CEFR_OFFERED_LEVELS.includes(value);
}

/** The levels of "One step up": the two just above her range (B2+ and C1 above the default B1 to B2). */
export function stepUpLevels(settings: DiscoverLevelSettings): CefrLevel[] {
  const above = levelIndex(settings.max) + 1;
  return CEFR_LEVELS.slice(above, above + 2);
}

/** Stored or saved level settings made whole; anything malformed falls back to the default. */
export function normalizeLevels(value: unknown): DiscoverLevelSettings {
  const stored = (value ?? {}) as Partial<Record<keyof DiscoverLevelSettings, unknown>>;
  const min = isOfferedLevel(stored.min) ? stored.min : DEFAULT_LEVELS.min;
  const max =
    isOfferedLevel(stored.max) && levelIndex(stored.max) >= levelIndex(min)
      ? stored.max
      : levelIndex(DEFAULT_LEVELS.max) >= levelIndex(min)
        ? DEFAULT_LEVELS.max
        : min;
  const unknown = stored.maxUnknownPerPage;
  const maxUnknownPerPage = typeof unknown === 'number' && Number.isFinite(unknown) && unknown >= 0 && unknown <= 500 ? unknown : null;
  return { min, max, maxUnknownPerPage };
}

/** One measured book as the import reads it. */
export interface MeasuredBook {
  path: string | null;
  title: string;
  author: string;
  cefr: CefrLevel;
  unknownPerPage: number | null;
  n95: number | null;
  pagesEst: number | null;
  genres: string[];
  measuredAt: Date | null;
}

const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/** "Sternberg, Jacques" as "Jacques Sternberg", the way book authors are stored. */
export function authorName(raw: string): string {
  const parts = raw.split(',').map((part) => part.trim());
  return parts.length === 2 && parts[0] && parts[1] ? `${parts[1]} ${parts[0]}` : raw.trim();
}

/**
 * The measuring script's file (a dict keyed by absolute path, or a list) read into books; entries without a
 * CEFR level, or with neither a title nor a path, are left out and counted.
 */
export function parseMeasuredBooks(body: unknown): { books: MeasuredBook[]; skipped: number } {
  const values = Array.isArray(body)
    ? body
    : body && typeof body === 'object'
      ? Object.entries(body as Record<string, unknown>).map(([path, value]) => ({ path, ...(value as object) }))
      : [];
  const books = values.flatMap((raw) => {
    const entry = (raw ?? {}) as Record<string, unknown>;
    const title = typeof entry.title === 'string' ? entry.title.trim() : '';
    const path = typeof entry.path === 'string' && entry.path ? entry.path : null;
    if (!isCefr(entry.cefr) || (!title && !path)) return [];
    const genres = Array.isArray(entry.genres)
      ? entry.genres.filter((genre): genre is string => typeof genre === 'string')
      : typeof entry.genre === 'string'
        ? [entry.genre]
        : [];
    const measured = typeof entry.measured_at === 'string' ? new Date(entry.measured_at) : null;
    const n95 = num(entry.n95);
    const pages = num(entry.pages_est);
    return [
      {
        path,
        title,
        author: typeof entry.author === 'string' ? authorName(entry.author) : '',
        cefr: entry.cefr,
        unknownPerPage: num(entry.unk_per_page),
        n95: n95 === null ? null : Math.round(n95),
        pagesEst: pages === null ? null : Math.round(pages),
        genres,
        measuredAt: measured && !Number.isNaN(measured.getTime()) ? measured : null,
      },
    ];
  });
  return { books, skipped: values.length - books.length };
}

/** A library folder as the app stores it, and the real path it leads to (its symlink target). */
export interface FolderRoot {
  folder: string;
  real: string;
}

/**
 * The paths a measured file may be stored under: as given, and under every library folder whose real path
 * holds it (the measuring script sees /datalib/..., the app a /books/... folder linked there).
 */
export function pathCandidates(path: string, roots: readonly FolderRoot[]): string[] {
  const under = roots
    .filter((root) => root.real !== root.folder && path.startsWith(`${root.real}/`))
    .map((root) => root.folder + path.slice(root.real.length));
  return [path, ...under];
}

/** The measuring script's genres shown under a Discover tab. */
export function levelGenresOf(tab: DiscoverGenreTab): string[] {
  return Object.entries(LEVEL_GENRE_TABS).flatMap(([genre, tabs]) => (tabs.includes(tab) ? [genre] : []));
}
