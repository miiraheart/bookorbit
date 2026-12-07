import { canonicalizeBookRequestIsbn, type BookDockMetadata } from '@bookorbit/types';

import type { BookRequestRow } from '../../../db/schema';
import { isbn13ToIsbn10, PROVIDER_ID_COLUMNS, providerIdColumn, workKeys } from '../../work-match/work-match-keys';

/**
 * Who a request import is filed as: the request's own title, authors, ISBN and provider id, with
 * the file's embedded tags standing in for any of them the request lacks. Fields neither side has
 * are left out, so the unattended metadata lookup still fills them, along with everything else it
 * found (description, cover, series).
 *
 * The lookup searches with the file's tags and takes its best guess, which can be another edition
 * or carry a provider's junk author ("TRN Harpman"). The person who made the request picked the
 * work, so what they picked outranks that guess.
 */
export function requestImportIdentity(
  request: Pick<BookRequestRow, 'title' | 'authors' | 'isbn10' | 'isbn13' | 'providerKey' | 'providerId' | 'metadataSources'>,
  embedded: BookDockMetadata | null,
  fetched: BookDockMetadata | null = null,
): BookDockMetadata {
  const identity: BookDockMetadata = {};

  // A lookup that found another work would leave its provider ids on the book, and the next
  // metadata refresh would fetch that record again. The file's own ids stay.
  if (lookupDisagrees(request, fetched)) {
    for (const column of [...Object.values(PROVIDER_ID_COLUMNS), 'hardcoverEditionId'] as const) {
      if (fetched?.[column]) identity[column] = embedded?.[column] ?? null;
    }
    if (fetched?.externalProviderIds) identity.externalProviderIds = embedded?.externalProviderIds ?? null;
  }

  const title = request.title.trim() || embedded?.title?.trim();
  if (title) identity.title = title;

  const authors = named(request.authors);
  const embeddedAuthors = named(embedded?.authors);
  if (authors.length) identity.authors = authors;
  else if (embeddedAuthors.length) identity.authors = embeddedAuthors;

  // Both spellings come from the one source, so the lookup's ISBN-10 of another edition never
  // sits beside the request's ISBN-13.
  const isbn13 = canonicalizeBookRequestIsbn(request.isbn10, request.isbn13) ?? canonicalizeBookRequestIsbn(embedded?.isbn10, embedded?.isbn13);
  if (isbn13) {
    identity.isbn13 = isbn13;
    identity.isbn10 = isbn13ToIsbn10(isbn13);
  }

  const column = request.providerKey ? providerIdColumn(request.providerKey) : null;
  const providerId = request.providerId?.trim();
  if (column && providerId) identity[column] = providerId;

  return identity;
}

function named(authors: ReadonlyArray<string | null | undefined> | null | undefined): string[] {
  return (authors ?? []).map((author) => author?.trim() ?? '').filter(Boolean);
}

/** The lookup names an ISBN the request never listed, or authors who share no surname with the request's. */
function lookupDisagrees(
  request: Pick<BookRequestRow, 'authors' | 'isbn10' | 'isbn13' | 'metadataSources'>,
  fetched: BookDockMetadata | null,
): boolean {
  if (!fetched) return false;
  const requested = workKeys({
    isbns: [request.isbn13, request.isbn10, ...(request.metadataSources ?? []).flatMap((source) => [source.isbn13, source.isbn10])],
    authors: request.authors,
  });
  const found = workKeys({ isbns: [fetched.isbn13, fetched.isbn10], authors: fetched.authors });
  const isbnDiffers = requested.isbn13s.size > 0 && found.isbn13s.size > 0 && ![...found.isbn13s].some((isbn) => requested.isbn13s.has(isbn));
  const authorsDiffer =
    requested.surnames.size > 0 && found.surnames.size > 0 && ![...found.surnames].some((surname) => requested.surnames.has(surname));
  return isbnDiffers || authorsDiffer;
}
