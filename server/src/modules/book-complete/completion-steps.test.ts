import {
  LINK_GRACE_MS,
  LINK_SKIPPED_NO_ACCESS,
  LINK_SKIPPED_NO_PERMISSION,
  NO_PERMISSION_READ_ALONG,
  nextCompletionStep,
  readAlongProgress,
  type CompletionSnapshot,
  type RequestSnapshot,
  PAIR_CHANGED,
} from './completion-steps';

const NOW = new Date('2026-12-11T12:00:00Z');
const ASKED = new Date('2026-12-11T10:00:00Z');

function request(status: string, matchedBookId: number | null = null, failureCode: string | null = null): RequestSnapshot {
  return { status, matchedBookId, failureCode };
}

function snapshot(overrides: Partial<CompletionSnapshot> = {}): CompletionSnapshot {
  return {
    ebookBookId: null,
    audiobookBookId: null,
    ebookRequest: request('searching'),
    audiobookRequest: request('downloading'),
    linked: false,
    pairedEbookBookId: null,
    pairedAt: null,
    askedAt: ASKED,
    stoppedOnPairChange: false,
    storedPairGone: false,
    pairFileLost: false,
    job: null,
    readAlongMade: false,
    bothLandedAt: null,
    linkSkip: null,
    mayReadAlong: true,
    now: NOW,
    ...overrides,
  };
}

const landed = { ebookRequest: request('available', 10), audiobookRequest: request('available', 20) };

describe('nextCompletionStep', () => {
  it('waits while either request is still on its way', () => {
    expect(nextCompletionStep(snapshot())).toEqual({ kind: 'wait', state: 'waiting', ebookBookId: null, audiobookBookId: null });
    expect(nextCompletionStep(snapshot({ ebookRequest: request('available', 10) }))).toEqual({
      kind: 'wait',
      state: 'waiting',
      ebookBookId: 10,
      audiobookBookId: null,
    });
  });

  it('takes a half already on the shelf as landed', () => {
    expect(nextCompletionStep(snapshot({ ebookRequest: null, ebookBookId: 10, audiobookRequest: request('available', 20) }))).toMatchObject({
      kind: 'wait',
      state: 'linking',
    });
  });

  it('never links again two shelf books it already paired, when an editor has since unlinked them', () => {
    const unlinkedAfterPairing = {
      ebookRequest: null,
      audiobookRequest: null,
      ebookBookId: 10,
      audiobookBookId: 20,
      linked: false,
      pairedEbookBookId: 10,
    };
    expect(nextCompletionStep(snapshot(unlinkedAfterPairing))).toEqual({ kind: 'build', ebookBookId: 10, audiobookBookId: 20, note: null });
    expect(nextCompletionStep(snapshot({ ...unlinkedAfterPairing, job: { id: 'j', status: 'processing' } }))).toMatchObject({
      kind: 'settle',
      state: 'building',
    });
  });

  describe('for a requester missing a permission', () => {
    const onShelf = { ebookRequest: null, audiobookRequest: null, ebookBookId: 10, audiobookBookId: 20 };

    it('pairs editions both on the shelf without linking them when the requester may not link, and says so', () => {
      expect(nextCompletionStep(snapshot({ ...onShelf, linkSkip: LINK_SKIPPED_NO_PERMISSION }))).toEqual({
        kind: 'pair',
        ebookBookId: 10,
        audiobookBookId: 20,
        replacesEbookBookId: null,
        note: LINK_SKIPPED_NO_PERMISSION,
      });
      expect(nextCompletionStep(snapshot({ ...onShelf, linkSkip: LINK_SKIPPED_NO_PERMISSION, pairedEbookBookId: 10 }))).toEqual({
        kind: 'build',
        ebookBookId: 10,
        audiobookBookId: 20,
        note: LINK_SKIPPED_NO_PERMISSION,
      });
      expect(
        nextCompletionStep(
          snapshot({ ...onShelf, linkSkip: LINK_SKIPPED_NO_PERMISSION, pairedEbookBookId: 10, job: { id: 'j', status: 'completed' } }),
        ),
      ).toEqual({
        kind: 'settle',
        state: 'ready',
        reason: LINK_SKIPPED_NO_PERMISSION,
        jobId: 'j',
      });
    });

    it('pairs without linking once a link was refused for a book the requester cannot edit, and keeps saying so', () => {
      expect(nextCompletionStep(snapshot({ ...onShelf, linkSkip: LINK_SKIPPED_NO_ACCESS }))).toEqual({
        kind: 'pair',
        ebookBookId: 10,
        audiobookBookId: 20,
        replacesEbookBookId: null,
        note: LINK_SKIPPED_NO_ACCESS,
      });
    });

    it('pauses before trying a link when the requester lost the read-along right, since no link could lead anywhere', () => {
      expect(nextCompletionStep(snapshot({ ...onShelf, mayReadAlong: false }))).toEqual({
        kind: 'settle',
        state: 'attention',
        reason: NO_PERMISSION_READ_ALONG,
        jobId: null,
      });
    });

    it('still waits for import pairing to link requested editions, which the link permission does not change', () => {
      expect(nextCompletionStep(snapshot({ ...landed, linkSkip: LINK_SKIPPED_NO_PERMISSION, bothLandedAt: NOW }))).toMatchObject({
        kind: 'wait',
        state: 'linking',
      });
    });

    it('stops before pairing and before building when the requester may not make read-alongs', () => {
      const stop = { kind: 'settle', state: 'attention', reason: NO_PERMISSION_READ_ALONG, jobId: null };
      expect(nextCompletionStep(snapshot({ ...landed, linked: true, mayReadAlong: false }))).toEqual(stop);
      expect(nextCompletionStep(snapshot({ ...landed, linked: true, pairedEbookBookId: 10, mayReadAlong: false }))).toEqual(stop);
      expect(nextCompletionStep(snapshot({ ...onShelf, linkSkip: LINK_SKIPPED_NO_PERMISSION, mayReadAlong: false }))).toEqual(stop);
      const sameBook = { ebookRequest: null, ebookBookId: 10, audiobookRequest: request('available', 10) };
      expect(nextCompletionStep(snapshot({ ...sameBook, mayReadAlong: false }))).toEqual(stop);
    });

    it('follows a read-along someone else started, whatever the requester may do', () => {
      expect(
        nextCompletionStep(snapshot({ ...landed, linked: true, pairedEbookBookId: 10, mayReadAlong: false, job: { id: 'j', status: 'processing' } })),
      ).toMatchObject({ kind: 'settle', state: 'building', jobId: 'j' });
    });
  });

  it.each(['failed', 'cancelled', 'rejected'])('stops when a request is %s', (status) => {
    expect(nextCompletionStep(snapshot({ audiobookRequest: request(status) }))).toEqual({
      kind: 'settle',
      state: 'failed',
      reason: `REQUEST_${status.toUpperCase()}`,
      jobId: null,
    });
  });

  it('waits for import pairing to link the editions, and never links on its own', () => {
    expect(nextCompletionStep(snapshot({ ...landed, bothLandedAt: NOW }))).toEqual({
      kind: 'wait',
      state: 'linking',
      ebookBookId: 10,
      audiobookBookId: 20,
    });
  });

  it('carries on when a request that failed is retried', () => {
    expect(nextCompletionStep(snapshot({ ebookRequest: request('searching') }))).toMatchObject({ kind: 'wait', state: 'waiting' });
  });

  it('carries on once a person links editions that import pairing would not', () => {
    const refused = { ...landed, audiobookRequest: request('available', 20, 'NOT_LINKED_EDITION') };
    expect(nextCompletionStep(snapshot({ ...refused, linked: true }))).toEqual({
      kind: 'pair',
      ebookBookId: 10,
      audiobookBookId: 20,
      replacesEbookBookId: null,
      note: null,
    });
  });

  it('asks a person when import pairing said why it did not link', () => {
    expect(nextCompletionStep(snapshot({ ...landed, audiobookRequest: request('available', 20, 'NOT_LINKED_LANGUAGE') }))).toEqual({
      kind: 'settle',
      state: 'attention',
      reason: 'NOT_LINKED_LANGUAGE',
      jobId: null,
    });
  });

  it('asks a person when the editions stay unlinked past the grace period', () => {
    const since = new Date(NOW.getTime() - LINK_GRACE_MS);
    expect(nextCompletionStep(snapshot({ ...landed, bothLandedAt: since }))).toMatchObject({
      kind: 'settle',
      state: 'attention',
      reason: 'NOT_LINKED',
    });
    const recent = new Date(NOW.getTime() - LINK_GRACE_MS + 1000);
    expect(nextCompletionStep(snapshot({ ...landed, bothLandedAt: recent }))).toMatchObject({ kind: 'wait', state: 'linking' });
  });

  it('pairs linked editions, replacing a pair the audiobook had with another ebook when this was asked for', () => {
    const before = new Date(ASKED.getTime() - 60_000);
    expect(nextCompletionStep(snapshot({ ...landed, linked: true, pairedEbookBookId: 99, pairedAt: before }))).toEqual({
      kind: 'pair',
      ebookBookId: 10,
      audiobookBookId: 20,
      replacesEbookBookId: 99,
      note: null,
    });
    // A pair stored before pairs were dated is as old as any ask.
    expect(nextCompletionStep(snapshot({ ...landed, linked: true, pairedEbookBookId: 99, pairedAt: null }))).toMatchObject({
      kind: 'pair',
      replacesEbookBookId: 99,
    });
    // Two shelf books are linked first, then paired over the old pair.
    expect(
      nextCompletionStep(
        snapshot({ ebookRequest: null, audiobookRequest: null, ebookBookId: 10, audiobookBookId: 20, pairedEbookBookId: 99, pairedAt: before }),
      ),
    ).toEqual({ kind: 'link', ebookBookId: 10, audiobookBookId: 20 });
  });

  it('once stopped on a changed pair, carries on only when this ebook is paired again, not when the pair is removed', () => {
    const stopped = { ...landed, linked: true, stoppedOnPairChange: true };
    expect(nextCompletionStep(snapshot({ ...stopped, pairedEbookBookId: null }))).toMatchObject({
      kind: 'settle',
      state: 'attention',
      reason: PAIR_CHANGED,
    });
    expect(nextCompletionStep(snapshot({ ...stopped, pairedEbookBookId: 99 }))).toMatchObject({
      kind: 'settle',
      state: 'attention',
      reason: PAIR_CHANGED,
    });
    expect(nextCompletionStep(snapshot({ ...stopped, pairedEbookBookId: 10 }))).toMatchObject({ kind: 'build' });
  });

  it('lifts that stop when the newer pair ebook has left the shelf, and pairs this one', () => {
    expect(
      nextCompletionStep(snapshot({ ...landed, linked: true, stoppedOnPairChange: true, pairedEbookBookId: null, storedPairGone: true })),
    ).toEqual({
      kind: 'pair',
      ebookBookId: 10,
      audiobookBookId: 20,
      replacesEbookBookId: null,
      note: null,
    });
  });

  it('follows its job when import linked, paired, and an editor unlinked the editions after', () => {
    expect(
      nextCompletionStep(
        snapshot({
          ...landed,
          linked: false,
          bothLandedAt: new Date(NOW.getTime() - 2 * LINK_GRACE_MS),
          pairedEbookBookId: 10,
          job: { id: 'j', status: 'processing' },
        }),
      ),
    ).toEqual({ kind: 'settle', state: 'building', reason: null, jobId: 'j' });
  });

  it('still links two shelf books when the audiobook is paired with another ebook', () => {
    expect(
      nextCompletionStep(
        snapshot({ ebookRequest: null, audiobookRequest: null, ebookBookId: 10, audiobookBookId: 20, linked: false, pairedEbookBookId: 99 }),
      ),
    ).toEqual({ kind: 'link', ebookBookId: 10, audiobookBookId: 20 });
  });

  it('keeps a pair made with another ebook after this was asked for, by a person or a later complete, and stops', () => {
    const after = new Date(ASKED.getTime() + 60_000);
    expect(nextCompletionStep(snapshot({ ...landed, linked: true, pairedEbookBookId: 99, pairedAt: after }))).toEqual({
      kind: 'settle',
      state: 'attention',
      reason: PAIR_CHANGED,
      jobId: null,
    });
    // Even once its own read-along is under way: a job kept for weeks never undoes a newer pair.
    expect(
      nextCompletionStep(snapshot({ ...landed, linked: true, pairedEbookBookId: 99, pairedAt: after, job: { id: 'j', status: 'processing' } })),
    ).toMatchObject({ kind: 'settle', state: 'attention', reason: PAIR_CHANGED });
    // Never links two shelf books first only to stop on the pair after.
    expect(
      nextCompletionStep(
        snapshot({ ebookRequest: null, audiobookRequest: null, ebookBookId: 10, audiobookBookId: 20, pairedEbookBookId: 99, pairedAt: after }),
      ),
    ).toMatchObject({ kind: 'settle', state: 'attention', reason: PAIR_CHANGED });
    // Changed back to this ebook, it carries on.
    expect(nextCompletionStep(snapshot({ ...landed, linked: true, pairedEbookBookId: 10, pairedAt: after }))).toMatchObject({ kind: 'build' });
  });

  it('builds straight away when the missing format landed in the same book', () => {
    const sameBook = { ebookRequest: null, ebookBookId: 10, audiobookRequest: request('available', 10) };
    expect(nextCompletionStep(snapshot(sameBook))).toEqual({ kind: 'build', ebookBookId: 10, audiobookBookId: 10, note: null });
    expect(nextCompletionStep(snapshot({ ...sameBook, job: { id: 'j', status: 'processing' } }))).toMatchObject({
      kind: 'settle',
      state: 'building',
    });
  });

  it('links two editions that were both on the shelf, since no import will', () => {
    expect(nextCompletionStep(snapshot({ ebookRequest: null, audiobookRequest: null, ebookBookId: 10, audiobookBookId: 20 }))).toEqual({
      kind: 'link',
      ebookBookId: 10,
      audiobookBookId: 20,
    });
  });

  it('is ready without a new job when the read-along was already made from this EPUB', () => {
    expect(nextCompletionStep(snapshot({ ...landed, linked: true, pairedEbookBookId: 10, readAlongMade: true }))).toEqual({
      kind: 'settle',
      state: 'ready',
      reason: null,
      jobId: null,
    });
  });

  it('queues the read-along once paired', () => {
    expect(nextCompletionStep(snapshot({ ...landed, linked: true, pairedEbookBookId: 10 }))).toEqual({
      kind: 'build',
      ebookBookId: 10,
      audiobookBookId: 20,
      note: null,
    });
  });

  it.each([
    ['queued', 'building', null],
    ['processing', 'building', null],
    ['awaiting_review', 'review', null],
    ['completed', 'ready', null],
    ['completed_with_warnings', 'ready', null],
    ['failed', 'failed', 'READ_ALONG_FAILED'],
    ['cancelled', 'failed', 'READ_ALONG_CANCELLED'],
  ])('follows a %s read-along job to %s', (status, state, reason) => {
    expect(nextCompletionStep(snapshot({ ...landed, linked: true, pairedEbookBookId: 10, job: { id: 'j1', status } }))).toEqual({
      kind: 'settle',
      state,
      reason,
      jobId: 'j1',
    });
  });

  it('shows the read-along column from the job', () => {
    expect(readAlongProgress('waiting', null)).toBe('none');
    expect(readAlongProgress('ready', null)).toBe('ready');
    expect(readAlongProgress('building', 'queued')).toBe('queued');
    expect(readAlongProgress('building', 'processing')).toBe('building');
    expect(readAlongProgress('review', 'awaiting_review')).toBe('review');
    expect(readAlongProgress('ready', 'completed')).toBe('ready');
    expect(readAlongProgress('failed', 'failed')).toBe('failed');
  });
});
