import type { BookDockMetadata } from '@bookorbit/types';

import { mergeBookDockMetadata } from '../../book-dock/book-dock-finalize.service';
import { requestImportIdentity } from './request-import-identity';

type IdentityRequest = Parameters<typeof requestImportIdentity>[0];

/** Request 109 as it was made from the Requests page. */
const HARPMAN_REQUEST: IdentityRequest = {
  title: 'I Who Have Never Known Men',
  authors: ['Jacqueline Harpman', 'Ros Schwartz', 'Sophie Mackintosh'],
  isbn10: '',
  isbn13: '9781473570801',
  providerKey: 'amazon',
  providerId: 'B09QJ8L8FF',
};

/** What the m4b's own tags said: no ISBN. */
const HARPMAN_TAGS = {
  title: 'I Who Have Never Known Men (Unabridged)',
  authors: ['Jacqueline Harpman'],
  publisher: 'Echo Point',
} as BookDockMetadata;

/** What the unattended Google lookup filed book 6618 with. */
const HARPMAN_LOOKUP = {
  title: 'I Who Have Never Known Men',
  authors: ['TRN Harpman'],
  isbn13: '9781945492624',
  isbn10: '1945492627',
  publisher: 'Transit Books',
  publishedYear: 2022,
  googleBooksId: 'KNpezwEACAAJ',
  description: 'A woman in a cage.',
} as BookDockMetadata;

function filedAs(request: IdentityRequest, embedded: BookDockMetadata | null, fetched: BookDockMetadata | null): BookDockMetadata | null {
  return mergeBookDockMetadata(embedded, mergeBookDockMetadata(fetched, requestImportIdentity(request, embedded), null), null);
}

describe('requestImportIdentity', () => {
  it("files the Harpman audiobook under the request's author and ISBN, not the lookup's", () => {
    const filed = filedAs(HARPMAN_REQUEST, HARPMAN_TAGS, HARPMAN_LOOKUP);

    expect(filed).toMatchObject({
      title: 'I Who Have Never Known Men',
      authors: ['Jacqueline Harpman', 'Ros Schwartz', 'Sophie Mackintosh'],
      isbn13: '9781473570801',
      isbn10: '1473570808',
      amazonId: 'B09QJ8L8FF',
    });
  });

  it('still takes the fields the request says nothing about from the lookup', () => {
    const filed = filedAs(HARPMAN_REQUEST, HARPMAN_TAGS, HARPMAN_LOOKUP);

    expect(filed).toMatchObject({ description: 'A woman in a cage.', publisher: 'Transit Books', googleBooksId: 'KNpezwEACAAJ' });
  });

  it("keeps the file's own tags where the request names nothing, rather than the lookup's guess", () => {
    const filed = filedAs(
      { ...HARPMAN_REQUEST, authors: [], isbn13: null, providerKey: null, providerId: null },
      { ...HARPMAN_TAGS, isbn13: '9781473570801' } as BookDockMetadata,
      HARPMAN_LOOKUP,
    );

    expect(filed).toMatchObject({ authors: ['Jacqueline Harpman'], isbn13: '9781473570801', isbn10: '1473570808' });
  });

  it('lets the lookup fill an identity field neither the request nor the file has', () => {
    const filed = filedAs({ ...HARPMAN_REQUEST, isbn13: null }, HARPMAN_TAGS, HARPMAN_LOOKUP);

    expect(filed).toMatchObject({ authors: ['Jacqueline Harpman', 'Ros Schwartz', 'Sophie Mackintosh'], isbn13: '9781945492624' });
  });

  it('reads an ISBN-10-only request as its ISBN-13 too', () => {
    expect(requestImportIdentity({ ...HARPMAN_REQUEST, isbn10: '1473570808', isbn13: null }, null)).toMatchObject({
      isbn13: '9781473570801',
      isbn10: '1473570808',
    });
  });

  it('ignores a provider key no book column stores', () => {
    const identity = requestImportIdentity({ ...HARPMAN_REQUEST, providerKey: 'somewhere', providerId: 'x1' }, null);

    expect(Object.values(identity)).not.toContain('x1');
  });
});
