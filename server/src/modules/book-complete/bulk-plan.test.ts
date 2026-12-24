import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import type { BookRequestAvailability, BookRequestSubmitResult } from '@bookorbit/types';

import { availabilityQuery, halfFromError, halfFromSubmit, kindsFor, skipFromAvailability, stoppedHalves } from './bulk-plan';

const none: BookRequestAvailability = { ownedBookId: null, existingRequestId: null, existingRequestStatus: null, alreadySubscribed: false };

function submitted(id: number, userId: number, subscribed: boolean): BookRequestSubmitResult {
  return { request: { id, userId } as never, subscribed };
}

function refused(errorCode: string, errorMeta: Record<string, unknown> = {}) {
  return new ConflictException({ message: 'refused', errorCode, errorMeta });
}

describe('bulk request skip rules', () => {
  it('asks for one medium, or both for "both" and "complete"', () => {
    expect(kindsFor('ebook')).toEqual(['ebook']);
    expect(kindsFor('audiobook')).toEqual(['audiobook']);
    expect(kindsFor('both')).toEqual(['ebook', 'audiobook']);
    expect(kindsFor('complete')).toEqual(['ebook', 'audiobook']);
  });

  it('checks availability with the identity a single request would send', () => {
    expect(
      availabilityQuery(
        {
          key: 'k',
          title: 'Circe',
          authors: ['Madeline Miller', 'X'],
          isbn13: '9780316556347',
          providerKey: 'goodreads',
          providerId: '35959740',
          language: 'en',
          targetBookId: 12,
        },
        'audiobook',
      ),
    ).toEqual({
      title: 'Circe',
      mediaKind: 'audiobook',
      author: 'Madeline Miller',
      isbn13: '9780316556347',
      providerKey: 'goodreads',
      providerId: '35959740',
      bookId: 12,
      language: 'en',
    });
    expect(availabilityQuery({ key: 'k', title: 'Circe', providerKey: 'goodreads' }, 'ebook')).toEqual({ title: 'Circe', mediaKind: 'ebook' });
  });

  it('asks for a book nothing is known about', () => {
    expect(skipFromAvailability('ebook', none)).toBeNull();
    expect(skipFromAvailability('ebook', undefined)).toBeNull();
  });

  it('skips a copy owned for certain, naming it', () => {
    expect(skipFromAvailability('ebook', { ...none, ownedBookId: 5 })).toMatchObject({
      outcome: 'skipped',
      reason: 'owned',
      bookId: 5,
      requestId: null,
    });
  });

  it('skips a book already requested, and lets the requester open it only when it is theirs to see', () => {
    expect(
      skipFromAvailability('audiobook', { ...none, existingRequestId: 40, existingRequestStatus: 'pending', alreadySubscribed: true }),
    ).toMatchObject({
      reason: 'requested',
      requestId: 40,
      requestVisible: true,
    });
    expect(
      skipFromAvailability('audiobook', { ...none, existingRequestId: 41, existingRequestStatus: 'pending', alreadySubscribed: false }),
    ).toMatchObject({
      reason: 'requested',
      requestId: null,
      requestVisible: false,
    });
  });

  it('skips a copy that may be owned, since submitting would be refused for it', () => {
    expect(skipFromAvailability('ebook', { ...none, possiblyOwnedBookId: 9, possiblyOwnedTitle: 'Circe' })).toMatchObject({
      reason: 'possiblyOwned',
      bookId: 9,
    });
  });

  it('puts a certain copy before a request and a request before a possible copy', () => {
    expect(skipFromAvailability('ebook', { ...none, ownedBookId: 1, existingRequestId: 2, possiblyOwnedBookId: 3 })?.reason).toBe('owned');
    expect(skipFromAvailability('ebook', { ...none, existingRequestId: 2, possiblyOwnedBookId: 3 })?.reason).toBe('requested');
  });

  it('counts a request the requester gets back as theirs, and a joined request of somebody else as a skip', () => {
    expect(halfFromSubmit('ebook', submitted(50, 7, false), 7)).toMatchObject({ outcome: 'requested', requestId: 50 });
    expect(halfFromSubmit('ebook', submitted(50, 7, true), 7)).toMatchObject({ outcome: 'requested', requestId: 50 });
    expect(halfFromSubmit('ebook', submitted(51, 3, true), 7)).toMatchObject({
      outcome: 'skipped',
      reason: 'requested',
      requestId: 51,
      requestVisible: true,
    });
  });

  it('reads a refusal by its code', () => {
    expect(halfFromError('ebook', refused('SUBMIT_POSSIBLY_OWNED', { bookId: 8, mediaKind: 'ebook' }))).toEqual({
      half: expect.objectContaining({ outcome: 'skipped', reason: 'possiblyOwned', bookId: 8 }),
      stop: false,
    });
    expect(halfFromError('ebook', new BadRequestException({ message: 'x', errorCode: 'SUBMIT_TARGET_BOOK_HAS_MEDIUM' })).half.reason).toBe('owned');
    expect(halfFromError('ebook', new ForbiddenException({ message: 'limit', errorCode: 'SUBMIT_SELF_SERVE_LIMIT' }))).toEqual({
      half: expect.objectContaining({ reason: 'selfServeLimit' }),
      stop: true,
    });
    expect(halfFromError('audiobook', new BadRequestException('Title is too long'))).toEqual({
      half: expect.objectContaining({ outcome: 'failed', message: 'Title is too long' }),
      stop: false,
    });
  });

  it('closes every half of an item left when a batch stops', () => {
    expect(stoppedHalves('both', 'selfServeLimit').map((half) => [half.mediaKind, half.reason])).toEqual([
      ['ebook', 'selfServeLimit'],
      ['audiobook', 'selfServeLimit'],
    ]);
  });
});
