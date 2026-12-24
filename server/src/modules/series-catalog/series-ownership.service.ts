import { Injectable } from '@nestjs/common';
import { MetadataProviderKey, seriesUnitClass, type SeriesCatalogEntryView } from '@bookorbit/types';

import { bookFolderName } from '../series/series-numbering.service';
import { titleProbePattern } from '../work-match/work-match-keys';
import { WorkMatchService, type WorkBook, type WorkVisibility } from '../work-match/work-match.service';
import { SeriesCatalogReadRepository, type SeriesMember } from './series-catalog-read.repository';
import { resolveSeriesOwnership, type OwnershipHit, type SeriesOwnership } from './series-ownership';

/** Authors borrowed from the owned books when the provider names none, so a title alone never decides. */
const FALLBACK_AUTHORS = 5;

export interface ListedEntry {
  entry: SeriesCatalogEntryView;
  isbn13s: string[];
}

export interface OwnedSeries {
  ownership: SeriesOwnership;
  /** Every book the answer rests on, by id. */
  books: Map<number, WorkBook>;
}

/**
 * Finds the reader's copies of every entry of a series, wherever they are filed. The shared matcher is
 * asked first; what it leaves missing is looked up once more by title, because it passes over a book
 * with no author, another make of the book, and the later books of a very prolific author.
 */
@Injectable()
export class SeriesOwnershipService {
  constructor(
    private readonly repo: SeriesCatalogReadRepository,
    private readonly works: WorkMatchService,
  ) {}

  async resolve(
    seriesName: string,
    listed: readonly ListedEntry[],
    members: readonly SeriesMember[],
    visibility: NonNullable<WorkVisibility> & { libraryIds: number[] },
  ): Promise<OwnedSeries> {
    if (listed.length === 0) return { ownership: { copies: new Map(), doubts: new Map() }, books: new Map() };

    const memberById = new Map(members.map((member) => [member.bookId, member]));
    const books = new Map<number, WorkBook>();
    const describe = async (bookIds: number[]) => {
      const unread = bookIds.filter((bookId) => !books.has(bookId));
      for (const book of await this.works.describeBooks(unread, visibility)) books.set(book.bookId, book);
    };
    await describe([...memberById.keys()]);

    const seriesAuthors = [...new Set([...books.values()].flatMap((book) => book.authors))].slice(0, FALLBACK_AUTHORS);
    const entries = listed.map(({ entry }) => ({ ...entry, authors: entry.authors.length > 0 ? entry.authors : seriesAuthors }));
    const hits = await this.matches(seriesName, listed, entries, visibility);
    await describe([...hits.values()].flat().map((hit) => hit.bookId));

    const settle = () =>
      resolveSeriesOwnership({
        seriesName,
        entries,
        books: [...books.values()].map((book) => {
          const member = memberById.get(book.bookId);
          const chapter = member !== undefined && seriesUnitClass(member.seriesUnit) === 'chapter';
          return {
            ...book,
            inSeries: member !== undefined,
            chapter,
            position: member && !chapter ? member.seriesIndex : null,
            folderName: member ? bookFolderName(member.folderPath) : null,
          };
        }),
        hits,
      });

    const first = settle();
    const missing = entries.filter((entry) => !first.copies.has(entry.id) && !first.doubts.has(entry.id));
    const patterns = [...new Set(missing.flatMap((entry) => titleProbePattern(entry.title) ?? []))];
    const titled = await this.repo.titledBookIds(patterns, visibility.libraryIds, visibility.contentFilters ?? undefined);
    const claimed = new Set([...first.copies.values()].flat().map((copy) => copy.bookId));
    const free = titled.filter((bookId) => !claimed.has(bookId) && !memberById.has(bookId));
    if (free.length === 0) return { ownership: first, books };

    await describe(free);
    // Offered to every missing entry: which titles and authors agree is the resolver's to say.
    const offered = free.map((bookId): OwnershipHit => ({ bookId, matchedOn: 'title', viaBookId: null }));
    for (const entry of missing) hits.set(entry.id, [...(hits.get(entry.id) ?? []), ...offered]);
    return { ownership: settle(), books };
  }

  private async matches(
    seriesName: string,
    listed: readonly ListedEntry[],
    entries: readonly SeriesCatalogEntryView[],
    visibility: WorkVisibility,
  ): Promise<Map<number, OwnershipHit[]>> {
    const asked = entries.flatMap((entry, index) =>
      titleSpellings(entry, seriesName).map((title) => ({ entry, isbns: listed[index]!.isbn13s, title })),
    );
    const found = await this.works.findSameWorkBooksMany(
      asked.map(({ entry, isbns, title }) => ({
        identity: {
          title,
          authors: entry.authors,
          isbns,
          // The column holds the slug for some books and the number for others.
          providerIds: [entry.slug, entry.providerBookId].map((id) => ({ provider: MetadataProviderKey.HARDCOVER, id })),
        },
        // As a request asks, so no book is offered here that a request would then call owned.
        recallTitleHead: true,
      })),
      visibility,
    );
    const hits = new Map<number, OwnershipHit[]>();
    asked.forEach(({ entry }, index) => hits.set(entry.id, [...(hits.get(entry.id) ?? []), ...found[index]!]));
    return hits;
  }
}

/**
 * How a copy may name the book. The matcher sets two titles apart when only one states a volume or the
 * series, so a book is asked for with each, for "The Eye of the World: Book One of The Wheel of Time"
 * and "Throne of Glass: Crown of Midnight".
 */
function titleSpellings(entry: SeriesCatalogEntryView, seriesName: string): string[] {
  if (entry.kind === 'compilation' || entry.position === null) return [entry.title];
  return [entry.title, `${entry.title} (Volume ${entry.position})`, `${seriesName}: ${entry.title}`];
}
