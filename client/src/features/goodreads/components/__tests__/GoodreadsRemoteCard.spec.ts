import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import type { GoodreadsShelfRow } from '@bookorbit/types'
import { i18n } from '@/i18n'
import GoodreadsRemoteCard from '../GoodreadsRemoteCard.vue'
import { installGoodreadsMessages } from '../../i18n'
import { useDisplaySettings } from '@/composables/useDisplaySettings'

installGoodreadsMessages()
const t = i18n.global.t

function row(overrides: Partial<GoodreadsShelfRow> = {}): GoodreadsShelfRow {
  return {
    key: '62335',
    goodreadsId: '62335',
    title: 'Le Petit Prince',
    authors: ['Antoine de Saint-Exupéry'],
    rating: 5,
    isbn13: null,
    coverUrl: null,
    readAt: null,
    shelves: ['to-read'],
    bookIds: [],
    source: 'me',
    firstSeenAt: '2026-11-25T00:00:00.000Z',
    isNew: true,
    request: null,
    requests: {},
    ...overrides,
  }
}

function mountCard(props: Partial<InstanceType<typeof GoodreadsRemoteCard>['$props']> = {}) {
  const Empty = defineComponent({ render: () => null })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: Empty }] })
  return mount(GoodreadsRemoteCard, {
    props: { row: row(), canRequest: true, ...props },
    global: { plugins: [router], stubs: { GoodreadsRemoteMenu: true } },
  })
}

describe('GoodreadsRemoteCard', () => {
  it("has the library card's dock: the main action requests while it can, the panel and the cover open the info", async () => {
    const wrapper = mountCard()

    expect(wrapper.find('[data-testid="grid-card-primary-label"]').text()).toBe(t('goodreads.requestShort'))
    await wrapper.find('[data-testid="grid-card-primary-action"]').trigger('click')
    await wrapper.find('[data-testid="grid-card-quick-view"]').trigger('click')
    await wrapper.find('[data-testid="goodreads-open"]').trigger('click')

    expect(wrapper.emitted('request')).toEqual([['ebook']])
    expect(wrapper.emitted('open')).toHaveLength(2)

    const asked = { id: 3, status: 'pending' as const }
    const both = mountCard({ row: row({ requests: { ebook: asked } }) })
    await both.find('[data-testid="grid-card-primary-action"]').trigger('click')
    expect(both.emitted('request')).toEqual([['audiobook']])
    const reader = mountCard({ canRequest: false })
    expect(reader.find('[data-testid="grid-card-primary-label"]').text()).toBe(t('goodreads.details'))
    await reader.find('[data-testid="grid-card-primary-action"]').trigger('click')
    expect(reader.emitted('open')).toHaveLength(1)
  })

  it('draws the library frame at 2/3 with the dock menu, the title on the cover, the NEW badge and the rating', () => {
    const wrapper = mountCard({ showLabel: true })

    expect(wrapper.find('.book-cover-surface').attributes('style')).toContain('aspect-ratio: 2 / 3')
    expect(wrapper.find('[data-testid="grid-card-dock-menu"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="grid-card-hover-title"]').text()).toBe('Le Petit Prince')
    expect(wrapper.find('[data-testid="goodreads-remote-label"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="goodreads-new-badge"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="goodreads-rating"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="goodreads-remote-pill"]').text()).toBe(t('goodreads.notInLibrary'))
  })

  it('shows the request status, or the unavailable copy, in the pill', () => {
    const approved = { id: 3, status: 'approved' as const }
    expect(
      mountCard({ row: row({ request: approved, requests: { ebook: approved } }) })
        .find('[data-testid="goodreads-remote-pill"]')
        .text(),
    ).toBe(t('bookRequests.status.approved'))
    expect(
      mountCard({ row: row({ bookIds: [999] }), unavailable: true })
        .find('[data-testid="goodreads-unavailable"]')
        .text(),
    ).toBe(t('goodreads.unavailableCopy'))
  })

  it('says what the page knows instead of Not in library, but never over a held copy or a request', () => {
    expect(mountCard({ pillLabel: 'Maybe in library' }).find('[data-testid="goodreads-remote-pill"]').text()).toBe('Maybe in library')
    expect(
      mountCard({ row: row({ bookIds: [5] }), pillLabel: 'Maybe in library' })
        .find('[data-testid="goodreads-remote-pill"]')
        .text(),
    ).toBe(t('goodreads.inLibrary'))
    const pending = { id: 4, status: 'pending' as const }
    expect(
      mountCard({ row: row({ request: pending, requests: { ebook: pending } }), pillLabel: 'Maybe in library' })
        .find('[data-testid="goodreads-remote-pill"]')
        .text(),
    ).toBe(t('bookRequests.status.pending'))
  })

  it('toggles the selection instead of opening while the page is selecting', async () => {
    const wrapper = mountCard({ selectionMode: true, selected: true })

    expect(wrapper.find('[data-testid="grid-card-primary-action"]').exists()).toBe(false)
    await wrapper.find('[data-testid="goodreads-open"]').trigger('click')

    expect(wrapper.emitted('toggle')).toHaveLength(1)
    expect(wrapper.emitted('open')).toBeUndefined()
  })

  it('puts the title and the kebab under the cover in below-cover mode, as library cards do', () => {
    const { cardInfoMode } = useDisplaySettings()
    cardInfoMode.value = 'below-cover'
    try {
      const wrapper = mountCard({ showLabel: true })

      expect(wrapper.find('[data-testid="goodreads-remote-label"]').text()).toContain('Le Petit Prince')
      expect(wrapper.findAllComponents({ name: 'GoodreadsRemoteMenu' })).toHaveLength(1)
      expect(wrapper.find('[data-testid="grid-card-dock-menu"]').exists()).toBe(false)
    } finally {
      cardInfoMode.value = 'hover-overlay'
    }
  })
})
