import { describe, expect, it } from 'vitest'
import { jobAiUse } from './job-ai'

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

  it('leaves every other job unmarked', () => {
    expect(jobAiUse({ type: 'request-download', kind: 'ebook', extra: null })).toBeNull()
    expect(jobAiUse({ type: 'bulk-run', kind: 'book-move', extra: null })).toBeNull()
    expect(jobAiUse({ type: 'library-scan', kind: null, extra: null })).toBeNull()
  })
})
