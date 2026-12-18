import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import SeriesCatalogReviewView from './SeriesCatalogReviewView.vue'

const apiMock = vi.hoisted(() => vi.fn<(input: string, init?: RequestInit) => Promise<Response>>())
const toast = vi.hoisted(() => ({ success: vi.fn<(message: string) => void>() }))
vi.mock('@/lib/api', () => ({ api: apiMock }))
vi.mock('vue-sonner', () => ({ toast }))

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const item = (seriesId: number) => ({
  seriesId,
  seriesName: `Series ${seriesId}`,
  candidates: [
    { id: '1', name: 'A', booksCount: 2 },
    { id: '2', name: 'A', booksCount: 1 },
  ],
})

const SheetStub = {
  name: 'SeriesCatalogLinkSheet',
  props: ['open', 'item'],
  emits: ['save', 'update:open'],
  template: '<div data-testid="sheet" :data-open="open" />',
}

function mountView() {
  return mount(SeriesCatalogReviewView, {
    global: { stubs: { SeriesCatalogLinkSheet: SheetStub, RouterLink: { props: ['to'], template: '<a><slot /></a>' } } },
  })
}

describe('SeriesCatalogReviewView', () => {
  beforeEach(() => {
    apiMock.mockReset()
    toast.success.mockReset()
  })

  it('lists the series to pick and takes one off once it is picked', async () => {
    apiMock.mockImplementation((url: string, init?: RequestInit) =>
      Promise.resolve(init?.method === 'PUT' ? json({}) : json({ items: [item(7367), item(9)], nextAfter: null })),
    )
    const wrapper = mountView()
    await flushPromises()
    expect(wrapper.findAll('[data-testid="series-catalog-review-row"]')).toHaveLength(2)

    await wrapper.get('[data-testid="series-catalog-pick-7367"]').trigger('click')
    expect(wrapper.get('[data-testid="sheet"]').attributes('data-open')).toBe('true')
    wrapper.findComponent({ name: 'SeriesCatalogLinkSheet' }).vm.$emit('save', '1')
    await flushPromises()

    expect(apiMock).toHaveBeenLastCalledWith(
      '/api/v1/series/7367/catalog/link',
      expect.objectContaining({ method: 'PUT', body: JSON.stringify({ providerSeriesId: '1' }) }),
    )
    expect(wrapper.findAll('[data-testid="series-catalog-review-row"]')).toHaveLength(1)
    expect(toast.success).toHaveBeenCalled()
  })

  it('says when there is nothing to pick', async () => {
    apiMock.mockResolvedValue(json({ items: [], nextAfter: null }))
    const wrapper = mountView()
    await flushPromises()
    expect(wrapper.find('[data-testid="series-catalog-review-empty"]').exists()).toBe(true)
  })

  it('loads the next page on request', async () => {
    apiMock.mockResolvedValueOnce(json({ items: [item(1)], nextAfter: 1 })).mockResolvedValueOnce(json({ items: [item(2)], nextAfter: null }))
    const wrapper = mountView()
    await flushPromises()
    await wrapper.get('button:not([data-testid])').trigger('click')
    await flushPromises()
    expect(apiMock).toHaveBeenLastCalledWith('/api/v1/series/catalog/review?after=1')
    expect(wrapper.findAll('[data-testid="series-catalog-review-row"]')).toHaveLength(2)
  })
})
