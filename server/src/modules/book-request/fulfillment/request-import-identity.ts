import { canonicalizeBookRequestIsbn, isLanguageTag, toRequestLanguage, type BookDockMetadata } from '@bookorbit/types';

import type { BookRequestRow } from '../../../db/schema';
import { normalizeBookDockMetadata } from '../../book-dock/book-dock-metadata.utils';
import { personTokenKey } from '../../read-aloud-pairs/read-aloud-match-keys';
import type { BookIdentity } from '../book-request.repository';
import {
  isbn13ToIsbn10,
  isEditionIdProvider,
  mergeWorkKeys,
  providerIdColumn,
  sameFullTitle,
  workAgreement,
  workKeys,
  workTitleKey,
} from '../../work-match/work-match-keys';

/** Fields that are a list and never null; every other field a lookup leaves is cleared with null. */
const LIST_FIELDS: ReadonlySet<string> = new Set(['authors', 'narrators', 'genres', 'tags']);

/**
 * Who a request import is filed as: the request's own title, author and work id, with the
 * file's embedded tags standing in for any of them the request lacks. Fields neither side has are
 * left out, so the unattended metadata lookup still fills them, along with everything else it found
 * (description, cover, series), unless it found another edition or work.
 *
 * The request's ISBN is not the file's: it names the work as it was found, often another format's
 * edition (the ebook's ISBN when its audiobook is asked for from the ebook's page). It stays on the
 * request, where pairing reads it as a key to the book it was asked from, and the file keeps its own.
 * `source` is that book, when the request was made from one.
 *
 * The lookup searches with the file's tags and takes its best guess, which can be another edition
 * or carry a provider's junk author ("TRN Harpman"). The person who made the request picked the
 * work, so what they picked outranks that guess. A lookup in another language than the file states
 * (the source book's, when the file states none) found another edition too. The file's own language
 * is always filed, and when neither the file nor an agreeing lookup says one, the source book's is.
 */
export function requestImportIdentity(
  request: Pick<BookRequestRow, 'title' | 'subtitle' | 'authors' | 'isbn10' | 'isbn13' | 'providerKey' | 'providerId' | 'metadataSources'>,
  embedded: BookDockMetadata | null,
  fetched: BookDockMetadata | null = null,
  source: BookIdentity | null = null,
): BookDockMetadata {
  const identity: BookDockMetadata = {};

  // A lookup that found another work would leave its provider ids on the book, and the next
  // metadata refresh would fetch that record again; its cover, blurb, language, subtitle and series
  // describe that other edition too. Nothing it found is kept: the file's own values stay.
  const language = referenceLanguage(embedded, source);
  const disagrees = lookupDisagrees(request, language, embedded, fetched, source);
  const found = disagrees ? normalizeBookDockMetadata(fetched) : null;
  const file = found ? normalizeBookDockMetadata(embedded) : null;
  for (const [field, value] of Object.entries(found ?? {})) {
    if (value === undefined) continue;
    const own = file?.[field as keyof BookDockMetadata];
    (identity as Record<string, unknown>)[field] = own !== undefined ? own : LIST_FIELDS.has(field) ? [] : null;
  }

  const bookLanguage = importLanguage(embedded, fetched, language, disagrees);
  // A file stating junk ("und", "eee") must not have it carried onto the book by the merge.
  if (bookLanguage !== null) identity.language = bookLanguage;
  else if (embedded?.language?.trim()) identity.language = null;

  const title = request.title.trim() || embedded?.title?.trim();
  if (title) identity.title = title;

  const embeddedAuthors = named(embedded?.authors);
  const authors = importAuthors(named(request.authors), [...named(source?.authors), ...embeddedAuthors]);
  if (authors.length) identity.authors = authors;
  else if (embeddedAuthors.length) identity.authors = embeddedAuthors;

  // Both spellings come from the one source, so the lookup's ISBN-10 of another edition never sits
  // beside the file's ISBN-13, and a lookup that found another work leaves no ISBN behind. Nor does
  // one that found the book the request was made from: that is the other format's edition.
  const isbn13 = canonicalizeBookRequestIsbn(embedded?.isbn10, embedded?.isbn13);
  if (isbn13) {
    identity.isbn13 = isbn13;
    identity.isbn10 = isbn13ToIsbn10(isbn13);
  } else if ((disagrees || lookupFoundSource(source, fetched)) && (fetched?.isbn13 || fetched?.isbn10)) {
    identity.isbn13 = null;
    identity.isbn10 = null;
  }

  // An edition id (an ASIN, a Google volume) names the edition the request was picked from, often
  // the print book or the other format, so like its ISBN it stays on the request as a key. A work
  // id is the same for every edition and holds for the file too.
  const column = request.providerKey && !isEditionIdProvider(request.providerKey) ? providerIdColumn(request.providerKey) : null;
  const providerId = request.providerId?.trim();
  if (column && providerId) identity[column] = providerId;

  return identity;
}

/**
 * A provider's author list can name the translator and the foreword writer beside the author, and a
 * book has no roles to tell them apart. So the request's first author is filed, and any other only
 * when the book it was made from or the file's own tags name that same person too. Each is spelled
 * as the shelf book, then the file, spells it, so one person keeps one author page.
 */
function importAuthors(requested: string[], vouched: string[]): string[] {
  const spelledAs = (name: string) => {
    const key = personTokenKey(name);
    return key ? vouched.find((other) => personTokenKey(other) === key) : undefined;
  };
  const [first, ...others] = requested;
  if (!first) return [];
  return [...new Set([spelledAs(first) ?? first, ...others.map(spelledAs).filter((name): name is string => name !== undefined)])];
}

function named(authors: ReadonlyArray<string | null | undefined> | null | undefined): string[] {
  return (authors ?? []).map((author) => author?.trim() ?? '').filter(Boolean);
}

/**
 * The two-letter code of the language the file states, else the source book's. Never the request's:
 * it is often only the requester's interface language, and a release picked by hand can be in any.
 */
function referenceLanguage(embedded: BookDockMetadata | null, source: BookIdentity | null): string | null {
  return [embedded?.language, source?.language].map(toRequestLanguage).find((code) => code !== null) ?? null;
}

/**
 * The language the imported book is filed under: the file's, else the lookup's where it agrees,
 * else the reference one. A well-formed tag is kept as written ("en-US", "pt-BR", "fil"); a name
 * becomes its code ("English" is "en"); a placeholder or junk ("und", "eee") is never filed.
 */
function importLanguage(
  embedded: BookDockMetadata | null,
  fetched: BookDockMetadata | null,
  reference: string | null,
  disagrees: boolean,
): string | null {
  const fromFile = filedLanguage(embedded?.language);
  if (fromFile) return fromFile;
  const fromLookup = disagrees ? null : filedLanguage(fetched?.language);
  return fromLookup ?? reference;
}

function filedLanguage(value: string | null | undefined): string | null {
  return isLanguageTag(value) ? value!.trim() : toRequestLanguage(value);
}

/** The lookup's ISBN is the one the book the request was made from carries, which is the other format's. */
function lookupFoundSource(source: BookIdentity | null, fetched: BookDockMetadata | null): boolean {
  if (!source || !fetched) return false;
  const own = workKeys({ isbns: [source.isbn13, source.isbn10] }).isbn13s;
  return [...workKeys({ isbns: [fetched.isbn13, fetched.isbn10] }).isbn13s].some((isbn) => own.has(isbn));
}

/**
 * The lookup states another language than the file or the source book (see `referenceLanguage`), or
 * names authors who share no surname with the request's, or another title by other people ("Dune: House Atreides" by
 * Brian Herbert for Frank Herbert's "Dune"), or an ISBN neither the request nor the file lists. A
 * request made from a book lists only that book's ISBN, the other format's, so there the file's own
 * edition is expected to carry another one, and an ISBN none of them lists counts only for a lookup
 * whose edition conflicts with the request's or the file's (another volume, abridged against unabridged).
 * The file's own ISBN never disagrees.
 */
function lookupDisagrees(
  request: Pick<BookRequestRow, 'title' | 'subtitle' | 'authors' | 'isbn10' | 'isbn13' | 'metadataSources'>,
  language: string | null,
  embedded: BookDockMetadata | null,
  fetched: BookDockMetadata | null,
  source: BookIdentity | null,
): boolean {
  if (!fetched) return false;
  const requested = mergeWorkKeys(
    workKeys({
      isbns: [request.isbn13, request.isbn10, ...(request.metadataSources ?? []).flatMap((source) => [source.isbn13, source.isbn10])],
      title: request.title,
      subtitle: request.subtitle,
      authors: request.authors,
      language,
    }),
    workKeys({ title: embedded?.title, subtitle: embedded?.subtitle, abridged: embedded?.abridged }),
  );
  const known = workKeys({ isbns: [embedded?.isbn13, embedded?.isbn10, source?.isbn13, source?.isbn10] }).isbn13s;
  const found = workKeys({
    isbns: [fetched.isbn13, fetched.isbn10],
    title: fetched.title,
    subtitle: fetched.subtitle,
    authors: fetched.authors,
    language: fetched.language,
    abridged: fetched.abridged,
  });
  const agreement = workAgreement(requested, found);
  const unknownIsbn = found.isbn13s.size > 0 && ![...found.isbn13s].some((isbn) => requested.isbn13s.has(isbn) || known.has(isbn));
  const isbnDiffers = unknownIsbn && (source ? agreement.edition === 'conflict' : requested.isbn13s.size > 0);
  const authorsDiffer =
    requested.surnames.size > 0 && found.surnames.size > 0 && ![...found.surnames].some((surname) => requested.surnames.has(surname));
  return agreement.language === 'conflict' || isbnDiffers || authorsDiffer || otherTitleByOthers(request, fetched);
}

/** Another title, subtitle included, and none of the request's people among the lookup's authors. */
function otherTitleByOthers(request: Pick<BookRequestRow, 'title' | 'subtitle' | 'authors'>, fetched: BookDockMetadata): boolean {
  const asked = workTitleKey(request.title, request.subtitle);
  const lookedUp = workTitleKey(fetched.title, fetched.subtitle);
  if (!asked || !lookedUp || sameFullTitle(asked, lookedUp)) return false;
  const people = new Set(named(request.authors).map(personTokenKey).filter(Boolean));
  const theirs = named(fetched.authors).map(personTokenKey).filter(Boolean);
  return people.size > 0 && theirs.length > 0 && !theirs.some((person) => people.has(person));
}
