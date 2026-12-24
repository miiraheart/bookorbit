import { nextTick, ref } from 'vue'
import { describe, expect, it } from 'vitest'
import type { BulkRequestItemPayload } from '@bookorbit/types'
import { useBulkSelection } from '../useBulkSelection'

const book = { key: 'book-1', title: 'Circe' } as BulkRequestItemPayload

describe('useBulkSelection', () => {
  it('leaves select mode and forgets the picks once selecting is no longer offered', async () => {
    const offered = ref(true)
    const selection = useBulkSelection(offered)
    selection.start()
    selection.toggle(book)
    await nextTick()
    expect(selection.selecting.value).toBe(true)
    expect(selection.count.value).toBe(1)

    offered.value = false
    await nextTick()
    expect(selection.selecting.value).toBe(false)
    expect(selection.count.value).toBe(0)

    offered.value = true
    await nextTick()
    expect(selection.selecting.value).toBe(false)
  })
})
