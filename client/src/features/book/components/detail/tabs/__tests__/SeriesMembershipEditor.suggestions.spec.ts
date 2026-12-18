import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BookSeriesIndexSuggestions } from '@bookorbit/types'
import type { EditableSeriesMembership } from '../../../../composables/useMetadataEditor'
import SeriesMembershipEditor from '../SeriesMembershipEditor.vue'

const apiMock = vi.hoisted(() => vi.fn<(input: string, init?: RequestInit) => Promise<Response>>())
vi.mock('@/lib/api', () => ({ api: apiMock }))

const SUGGESTIONS: BookSeriesIndexSuggestions = {
  bookId: 2172,
  memberships: [
    {
      seriesId: 7367,
      seriesName: 'The Wheel of Time',
      singleVolumeName: false,
      suggestions: [{ value: '7', sources: ['title', 'folder'], evidence: 'Book 7' }],
    },
  ],
}

function mountHost(memberships: EditableSeriesMembership[], bookId?: number) {
  const Host = defineComponent({
    components: { SeriesMembershipEditor },
    setup() {
      const value = ref<EditableSeriesMembership[]>(memberships)
      const searchFn = vi.fn<(query: string) => Promise<string[]>>().mockResolvedValue([])
      return { value, searchFn, bookId }
    },
    template: '<SeriesMembershipEditor v-model="value" :search-fn="searchFn" :book-id="bookId" />',
  })
  const attachTo = document.createElement('div')
  document.body.appendChild(attachTo)
  return mount(Host, { attachTo })
}

describe('SeriesMembershipEditor position suggestions', () => {
  beforeEach(() => {
    apiMock.mockReset()
    apiMock.mockResolvedValue(new Response(JSON.stringify(SUGGESTIONS), { status: 200 }))
  })

  it('offers the position the title and folder name, and fills the field when picked', async () => {
    const wrapper = mountHost([{ seriesName: 'The Wheel of Time', seriesIndex: null, expectedBookCount: null }], 2172)
    await flushPromises()

    expect(apiMock).toHaveBeenCalledWith('/api/v1/series/index-suggestions?bookId=2172')
    await wrapper.get('[data-testid="series-index-suggestion-trigger"]').trigger('click')
    await flushPromises()
    const suggestion = document.querySelector<HTMLButtonElement>('[data-testid="series-index-suggestion"]')
    expect(suggestion?.textContent).toContain('#7')
    suggestion?.click()
    await flushPromises()

    expect((wrapper.vm as unknown as { value: EditableSeriesMembership[] }).value[0]?.seriesIndex).toBe('7')
    expect(wrapper.find('[data-testid="series-index-suggestion-trigger"]').exists()).toBe(false)
  })

  it('never shows a suggestion where a position is already set', async () => {
    const wrapper = mountHost([{ seriesName: 'The Wheel of Time', seriesIndex: '6', expectedBookCount: null }], 2172)
    await flushPromises()

    expect(wrapper.find('[data-testid="series-index-suggestion-trigger"]').exists()).toBe(false)
  })

  it('asks nothing when several books are edited at once', async () => {
    const wrapper = mountHost([{ seriesName: 'The Wheel of Time', seriesIndex: null, expectedBookCount: null }])
    await flushPromises()

    expect(apiMock).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="series-index-suggestion-trigger"]').exists()).toBe(false)
  })
})
