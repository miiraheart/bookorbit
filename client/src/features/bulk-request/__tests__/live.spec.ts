import { describe, expect, it } from 'vitest'
import type { BookCompletion, BookCompletionHalf, BulkRequestBatch } from '@bookorbit/types'
import { batchSettled, halfLine, readAlongStep, stepLine } from '../lib/live'

const half = (overrides: Partial<BookCompletionHalf> = {}): BookCompletionHalf => ({
  requestId: 7,
  status: 'approved',
  bookId: null,
  download: null,
  ...overrides,
})

function completion(overrides: Partial<BookCompletion> = {}): BookCompletion {
  return {
    id: 1,
    title: 'Circe',
    state: 'waiting',
    ebook: half({ requestId: null, status: null, bookId: 3 }),
    audiobook: half(),
    paired: false,
    readAlong: 'none',
    readAlongJobId: null,
    readAlongStage: null,
    readAlongPercent: null,
    reason: null,
    updatedAt: '2026-12-11T00:00:00Z',
    ...overrides,
  }
}

describe('live Get complete lines', () => {
  it('says each half as it moves: requested, searching, downloading with its percent, filing, filed', () => {
    expect(halfLine(half(), undefined)).toEqual({ key: 'requested', percent: null })
    expect(halfLine(half({ status: 'searching' }), undefined)?.key).toBe('searching')
    expect(halfLine(half({ download: { status: 'downloading', percent: 12 } }), undefined)).toEqual({
      key: 'downloading',
      params: { percent: 12 },
      percent: 12,
    })
    expect(halfLine(half({ download: { status: 'downloading', percent: 12 } }), { status: 'downloading', progressPercent: 42 })?.percent).toBe(42)
    expect(halfLine(half({ download: { status: 'importing', percent: 100 } }), undefined)?.key).toBe('filing')
    expect(halfLine(half({ bookId: 9, status: 'available' }), undefined)).toEqual({ key: 'filed', percent: null })
  })

  it('names the read-along stage the way the read-along card does, with its percent', () => {
    expect(readAlongStep('generating_emissions')).toBe('speech')
    expect(readAlongStep('aligning')).toBe('align')
    expect(readAlongStep(null)).toBe('queued')
    expect(stepLine(completion({ state: 'building', readAlongStage: 'aligning', readAlongPercent: 64 }))).toEqual({
      key: 'building',
      params: { step: 'align', percent: 64 },
      percent: 64,
    })
    expect(stepLine(completion({ state: 'linking' }))?.key).toBe('linking')
    expect(stepLine(completion({ state: 'waiting' }))).toBeNull()
  })

  it('is not all done while a complete is still under way, even once every book was asked for', () => {
    const batch: BulkRequestBatch = {
      id: 5,
      action: 'complete',
      createdAt: '',
      stoppedReason: null,
      items: [{ key: 'a', title: 'Circe', status: 'done', halves: [], completionId: 1 }],
    }
    expect(batchSettled(batch, new Map([[1, completion({ state: 'building' })]]))).toBe(false)
    expect(batchSettled(batch, new Map())).toBe(false)
    expect(batchSettled(batch, new Map([[1, completion({ state: 'ready' })]]))).toBe(true)
    expect(batchSettled({ ...batch, action: 'ebook', items: [{ ...batch.items[0]!, completionId: null }] }, new Map())).toBe(true)
  })
})
