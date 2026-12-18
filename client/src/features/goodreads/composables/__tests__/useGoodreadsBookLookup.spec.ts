import { describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { effectScope, ref } from 'vue'
import type { GoodreadsShelfRow, MetadataCandidate } from '@bookorbit/types'

const search = vi.hoisted(() => ({ results: null as unknown as ReturnType<typeof ref<MetadataCandidate[]>> }))

vi.mock('@/features/book/composables/useMetadataSearch', async () => {
  const { ref: vueRef } = await import('vue')
  search.results = vueRef<MetadataCandidate[]>([])
  return {
    useMetadataSearch: () => ({
      results: search.results,
      isStreaming: vueRef(false),
      loadProviders: vi.fn<() => Promise<void>>(() => Promise.resolve()),
      search: vi.fn<(query: unknown) => Promise<void>>(() => Promise.resolve()),
    }),
  }
})
vi.mock('../../api/goodreads.api', () => ({ lookupGoodreadsBook: vi.fn<(id: string) => Promise<MetadataCandidate | null>>(() => Promise.resolve(null)) }))

import { useGoodreadsBookLookup } from '../useGoodreadsBookLookup'

const row = { source: 'me', key: '1', goodreadsId: null, isbn13: null, title: 'The Hunt (The Hunt, #1)', authors: ['Andrew Fukuda'] } as unknown as GoodreadsShelfRow

function candidate(title: string, authors: string[] | undefined): MetadataCandidate {
  return { title, authors, description: 'A book.' } as MetadataCandidate
}

describe('useGoodreadsBookLookup fallback search', () => {
  it('keeps only results whose title and an author surname match, never another author’s book with the same title', async () => {
    const scope = effectScope()
    const lookup = scope.run(() => useGoodreadsBookLookup(() => row))!
    await flushPromises()
    search.results.value = [
      candidate('The Hunt', ['Lucy Foley']),
      candidate('The Hunt', undefined),
      candidate('The Hunt', ['A. Fukuda']),
    ]
    expect(lookup.candidate.value?.authors).toEqual(['A. Fukuda'])
    search.results.value = [candidate('The Hunt', ['Lucy Foley'])]
    expect(lookup.candidate.value).toBeNull()
    scope.stop()
  })
})
