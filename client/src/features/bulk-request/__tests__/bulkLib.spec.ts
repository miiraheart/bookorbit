import { describe, expect, it } from 'vitest'
import type { BookCompletion, BulkRequestBatch, BulkRequestHalfResult, GoodreadsShelfItem, MetadataCandidate } from '@bookorbit/types'
import { candidatePayload, goodreadsItemPayload, libraryBookPayload, pickedDestination } from '../lib/payload'
import { batchDone, completionNoticeKey, doneCount, halfLabelKey, halfLink } from '../lib/result'
import { completionOpen, halfStatusKey, reasonCode, reasonDetail } from '../lib/completion'
import { uniquePayloads } from '@/features/discover/composables/useDiscoverBulk'

const half = (fields: Partial<BulkRequestHalfResult>): BulkRequestHalfResult => ({
  mediaKind: 'ebook',
  outcome: 'skipped',
  reason: null,
  requestId: null,
  requestVisible: false,
  bookId: null,
  message: null,
  ...fields,
})

describe('bulk request payloads', () => {
  it('builds a Goodreads row the way its own Request button does, without the series tag', () => {
    const item = {
      key: '123',
      goodreadsId: '123',
      title: 'Circe (Circe, #1)',
      authors: ['Madeline Miller'],
      isbn13: '9780316556347',
      coverUrl: 'https://img/c.jpg',
    } as GoodreadsShelfItem
    expect(goodreadsItemPayload(item, 'fr')).toEqual({
      key: '123',
      title: 'Circe',
      authors: ['Madeline Miller'],
      isbn13: '9780316556347',
      coverUrl: 'https://img/c.jpg',
      language: 'fr',
      providerKey: 'goodreads',
      providerId: '123',
    })
  })

  it('leaves out a Goodreads cover that is not an http or https address, so one bad row never refuses the batch', () => {
    const row = (coverUrl: string) => ({ key: '9', goodreadsId: '9', title: 'Dune', authors: ['Frank Herbert'], coverUrl }) as GoodreadsShelfItem
    expect(goodreadsItemPayload(row('/assets/nophoto.png'), null)).not.toHaveProperty('coverUrl')
    expect(goodreadsItemPayload(row('data:image/png;base64,AAAA'), null)).not.toHaveProperty('coverUrl')
    expect(goodreadsItemPayload(row('not a url'), null)).not.toHaveProperty('coverUrl')
    expect(goodreadsItemPayload(row(`https://img.example/${'a'.repeat(2048)}.jpg`), null)).not.toHaveProperty('coverUrl')
    expect(goodreadsItemPayload(row('https://img.example/a b.jpg'), null)).not.toHaveProperty('coverUrl')
    expect(goodreadsItemPayload(row('https://img.example/<b>.jpg'), null)).not.toHaveProperty('coverUrl')
    expect(goodreadsItemPayload(row('https://img_cdn.example/d.jpg'), null)).not.toHaveProperty('coverUrl')
    expect(goodreadsItemPayload(row('http://img/d.jpg'), null)).toMatchObject({ coverUrl: 'http://img/d.jpg' })
  })

  it('asks for a library book from that book, with a whole series position only', () => {
    expect(
      libraryBookPayload({
        id: 7,
        title: 'Dune',
        authors: [{ name: 'Frank Herbert' }],
        isbn13: null,
        language: 'en',
        seriesName: 'Dune',
        seriesIndex: '1',
      }),
    ).toEqual({
      key: 'book-7',
      title: 'Dune',
      targetBookId: 7,
      authors: ['Frank Herbert'],
      language: 'en',
      seriesName: 'Dune',
      seriesIndex: 1,
    })
    expect(libraryBookPayload({ id: 8, title: null, authors: ['A'], seriesIndex: '1.5' })).toEqual({
      key: 'book-8',
      title: '#8',
      targetBookId: 8,
      authors: ['A'],
    })
  })

  it('builds a search result from its record, chosen ISBN, shown cover and form language', () => {
    const candidate = {
      provider: 'hardcover',
      providerId: 'h1',
      title: 'Circe',
      authors: ['Madeline Miller'],
      seriesName: null,
      seriesIndex: '02',
      publishedYear: 2018,
    } as unknown as MetadataCandidate
    expect(candidatePayload('g1', candidate, { isbn13: '978', coverUrl: 'javascript:alert(1)', language: null })).toEqual({
      key: 'g1',
      title: 'Circe',
      authors: ['Madeline Miller'],
      seriesIndex: 2,
      isbn13: '978',
      publishedYear: 2018,
      providerKey: 'hardcover',
      providerId: 'h1',
    })
  })
})

describe('Discover page payloads', () => {
  it('lists a book shown on two shelves once', () => {
    const item = (key: string) => ({ key, title: key }) as never
    expect(
      uniquePayloads([item('a'), item('b'), item('a')], (entry: { key: string }) => ({ key: entry.key, title: entry.key })).map((p) => p.key),
    ).toEqual(['a', 'b'])
  })
})

describe('picked destinations', () => {
  it('keeps only what was picked on the form', () => {
    expect(pickedDestination(3, null, ['epub'])).toEqual({ targetLibraryId: 3, preferredFormats: ['epub'] })
    expect(pickedDestination(null, null, [])).toBeNull()
    const candidate = { provider: 'hardcover', providerId: 'h1', title: 'Circe' } as unknown as MetadataCandidate
    expect(
      candidatePayload('g', candidate, { isbn13: null, coverUrl: null, language: null, destinations: { audiobook: { targetLibraryId: 4 } } })
        .destinations,
    ).toEqual({
      audiobook: { targetLibraryId: 4 },
    })
  })
})

describe('bulk request results', () => {
  const batch = (statuses: ('queued' | 'running' | 'done')[]): BulkRequestBatch => ({
    id: 1,
    action: 'ebook',
    createdAt: '',
    stoppedReason: null,
    items: statuses.map((status, index) => ({ key: String(index), title: 't', status, halves: [], completionId: null })),
  })

  it('counts what is done', () => {
    expect(batchDone(batch(['done', 'running']))).toBe(false)
    expect(batchDone(batch(['done', 'done']))).toBe(true)
    expect(batchDone(null)).toBe(false)
    expect(doneCount(batch(['done', 'queued', 'done']))).toBe(2)
  })

  it('says why a half was skipped and links to the request only when it may be opened', () => {
    expect(halfLabelKey(half({ reason: 'owned' }))).toBe('reason.owned')
    expect(halfLabelKey(half({ outcome: 'requested' }))).toBe('outcome.requested')
    expect(halfLink(half({ reason: 'requested', requestId: 4, requestVisible: true }))).toEqual({ kind: 'request', id: 4 })
    expect(halfLink(half({ reason: 'requested', requestId: 4, requestVisible: false }))).toBeNull()
    expect(halfLink(half({ reason: 'owned', bookId: 9 }))).toEqual({ kind: 'book', id: 9 })
  })
})

describe('a book asked for complete that is not followed', () => {
  const item = (fields: Partial<BulkRequestBatch['items'][number]>): BulkRequestBatch['items'][number] => ({
    key: 'a',
    title: 'Circe',
    status: 'done',
    completionId: null,
    halves: [half({ reason: 'owned', bookId: 3 }), half({ mediaKind: 'audiobook', reason: 'requested', requestId: 40, requestVisible: false })],
    ...fields,
  })

  it('says why when somebody else request blocks it, naming the format to join', () => {
    expect(completionNoticeKey('complete', item({}))).toBe('sheet.notCompleted.foreignRequest.audiobook')
  })

  it('says it was not followed for any other reason', () => {
    expect(
      completionNoticeKey(
        'complete',
        item({
          halves: [
            half({ reason: 'possiblyOwned', bookId: 3 }),
            half({ mediaKind: 'audiobook', outcome: 'requested', requestId: 41, requestVisible: true }),
          ],
        }),
      ),
    ).toBe('sheet.notCompleted.other')
  })

  it('says following could not start, not that a format is missing, when both formats are in hand', () => {
    const both = [half({ reason: 'owned', bookId: 3 }), half({ mediaKind: 'audiobook', outcome: 'requested', requestId: 41, requestVisible: true })]
    expect(completionNoticeKey('complete', item({ halves: both }))).toBe('sheet.notCompleted.trackingFailed')
  })

  it('says nothing for a followed book, one still waiting, or another action', () => {
    expect(completionNoticeKey('complete', item({ completionId: 5 }))).toBeNull()
    expect(completionNoticeKey('complete', item({ status: 'running' }))).toBeNull()
    expect(completionNoticeKey('both', item({}))).toBeNull()
  })
})

describe('complete book progress', () => {
  it('reads a stored reason as a code and the service sentence after it', () => {
    expect(reasonCode('PAIR_REFUSED: This book has no audiobook file')).toBe('PAIR_REFUSED')
    expect(reasonDetail('PAIR_REFUSED: This book has no audiobook file')).toBe('This book has no audiobook file')
    expect(reasonCode('NOT_LINKED_LANGUAGE')).toBe('NOT_LINKED_LANGUAGE')
    expect(reasonDetail('NOT_LINKED_LANGUAGE')).toBeNull()
    expect(reasonCode(null)).toBeNull()
  })

  it('says a half is in the library when it was there before the request', () => {
    expect(halfStatusKey({ requestId: 1, status: 'downloading', bookId: null })).toBe('bookRequests.status.downloading')
    expect(halfStatusKey({ requestId: null, status: null, bookId: 3 })).toBe('onShelf')
    expect(halfStatusKey({ requestId: null, status: null, bookId: null })).toBeNull()
  })

  it('keeps following a complete book until it is ready or stopped', () => {
    const at = (state: BookCompletion['state']) => ({ state }) as BookCompletion
    expect(completionOpen(at('building'))).toBe(true)
    expect(completionOpen(at('ready'))).toBe(false)
    expect(completionOpen(at('attention'))).toBe(false)
  })

  it('keeps following a stopped one while its read-along is still being built, so its end shows without a reload', () => {
    const at = (readAlong: BookCompletion['readAlong']) => ({ state: 'failed', readAlong }) as BookCompletion
    expect(completionOpen(at('building'))).toBe(true)
    expect(completionOpen(at('queued'))).toBe(true)
    expect(completionOpen(at('ready'))).toBe(false)
  })
})
