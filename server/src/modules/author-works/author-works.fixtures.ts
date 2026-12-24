import type { LocalAuthorBook } from './author-works-match';
import type { HardcoverContributor } from '../../common/utils/hardcover-credits.utils';
import type { HardcoverAuthorBook, HardcoverAuthorCandidate, HardcoverAuthorContribution } from './hardcover-author.client';

let nextId = 1;

export function contributor(name: string, contribution: string | null = 'Author', id = 1): HardcoverContributor {
  return { contribution, author: { id, name } };
}

export function hardcoverBook(overrides: Partial<HardcoverAuthorBook> = {}): HardcoverAuthorBook {
  const id = overrides.id ?? nextId++;
  return {
    id,
    title: `Book ${id}`,
    subtitle: null,
    slug: `book-${id}`,
    users_count: 100,
    ratings_count: 10,
    rating: 4,
    release_year: 2000,
    image: null,
    contributions: [contributor('China Miéville')],
    featured_book_series: null,
    default_ebook_edition: null,
    default_physical_edition: null,
    languages: [{ language: { code2: 'en' } }],
    local: [],
    ...overrides,
  };
}

export function entry(overrides: Partial<HardcoverAuthorBook> = {}, contribution: string | null = 'Author'): HardcoverAuthorContribution {
  return { contribution, book: hardcoverBook(overrides) };
}

export function candidate(
  id: number,
  entries: HardcoverAuthorContribution[],
  overrides: Partial<HardcoverAuthorCandidate> = {},
): HardcoverAuthorCandidate {
  return { id, name: 'China Miéville', users_count: 10, works: entries, more: [], aliases: [], ...overrides };
}

export function localBook(overrides: Partial<LocalAuthorBook> = {}): LocalAuthorBook {
  return { id: nextId++, title: 'Untitled', subtitle: null, isbn13: null, language: 'en', hardcoverSlug: null, ...overrides };
}
