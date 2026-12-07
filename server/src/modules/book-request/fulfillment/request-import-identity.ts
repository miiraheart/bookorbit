import { canonicalizeBookRequestIsbn, type BookDockMetadata } from '@bookorbit/types';

import type { BookRequestRow } from '../../../db/schema';
import { isbn13ToIsbn10, providerIdColumn } from '../../work-match/work-match-keys';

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
  request: Pick<BookRequestRow, 'title' | 'authors' | 'isbn10' | 'isbn13' | 'providerKey' | 'providerId'>,
  embedded: BookDockMetadata | null,
): BookDockMetadata {
  const identity: BookDockMetadata = {};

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
