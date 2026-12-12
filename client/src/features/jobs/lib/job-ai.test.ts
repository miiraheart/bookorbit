import { describe, expect, it } from 'vitest'
import { completionAiUse, jobAiUse } from './job-ai'

describe('jobAiUse', () => {
  it('marks a story guide as a language model job, naming its models', () => {
    expect(jobAiUse({ type: 'story-guide', kind: 'build', extra: { aiModels: ['gemma3:4b'] } })).toEqual({ model: 'language', names: ['gemma3:4b'] })
    expect(jobAiUse({ type: 'story-guide', kind: 'build', extra: null })).toEqual({ model: 'language', names: [] })
  })

  it('marks a read-along build and the bulk runs that start either', () => {
    expect(jobAiUse({ type: 'read-along', kind: null, extra: null })?.model).toBe('speech')
    expect(jobAiUse({ type: 'bulk-run', kind: 'book-read-aloud', extra: null })?.model).toBe('speech')
    expect(jobAiUse({ type: 'bulk-run', kind: 'book-story-guide', extra: null })?.model).toBe('language')
  })

  it('marks a complete on the Jobs page while it builds its read-along', () => {
    const completion = { state: 'building', readAlong: 'building' } as never
    expect(jobAiUse({ type: 'book-complete', kind: null, extra: { completion } })?.model).toBe('speech')
  })

  it('leaves every other job unmarked', () => {
    expect(jobAiUse({ type: 'request-download', kind: 'ebook', extra: null })).toBeNull()
    expect(jobAiUse({ type: 'bulk-run', kind: 'book-move', extra: null })).toBeNull()
    expect(jobAiUse({ type: 'library-scan', kind: null, extra: null })).toBeNull()
  })
})

describe('completionAiUse', () => {
  it('marks a complete once it builds its read-along', () => {
    expect(completionAiUse({ state: 'building', readAlong: 'building' })?.model).toBe('speech')
    expect(completionAiUse({ state: 'pairing', readAlong: 'queued' })?.model).toBe('speech')
    expect(completionAiUse({ state: 'waiting', readAlong: 'none' })).toBeNull()
  })
})
