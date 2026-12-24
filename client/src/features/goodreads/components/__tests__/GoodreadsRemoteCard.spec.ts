import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, KeepAlive, nextTick, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import type { GoodreadsShelfRow } from '@bookorbit/types'
import { i18n } from '@/i18n'
import GoodreadsRemoteCard from '../GoodreadsRemoteCard.vue'
import { installGoodreadsMessages } from '../../i18n'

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

function mountCard(props: Partial<InstanceType<typeof GoodreadsRemoteCard>['$props']> = {}, slots: Record<string, string> = {}) {
  const Empty = defineComponent({ render: () => null })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: Empty }] })
  return mount(GoodreadsRemoteCard, {
    props: { row: row(), canRequest: true, ...props },
    slots,
    global: { plugins: [router], stubs: { GoodreadsRemoteMenu: true } },
  })
}

describe('GoodreadsRemoteCard', () => {
  it('opens the book info from the centre button and never requests from it', async () => {
    const wrapper = mountCard()

    await wrapper.find('[data-testid="goodreads-remote-primary"]').trigger('click')
    await wrapper.find('[data-testid="goodreads-remote-info"]').trigger('click')
    await wrapper.find('[data-testid="goodreads-open"]').trigger('click')

    expect(wrapper.emitted('open')).toHaveLength(3)
    expect(wrapper.emitted('request')).toBeUndefined()
  })

  it('draws the library frame at 2/3 with its kebab, the NEW badge and the rating', () => {
    const wrapper = mountCard()

    expect(wrapper.find('.book-cover-surface').attributes('style')).toContain('aspect-ratio: 2 / 3')
    expect(wrapper.findComponent({ name: 'GoodreadsRemoteMenu' }).exists()).toBe(true)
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

    expect(wrapper.find('[data-testid="goodreads-remote-primary"]').exists()).toBe(false)
    await wrapper.find('[data-testid="goodreads-open"]').trigger('click')

    expect(wrapper.emitted('toggle')).toHaveLength(1)
    expect(wrapper.emitted('open')).toBeUndefined()
  })

  it('puts the title and the kebab under the cover in below-cover mode', () => {
    const wrapper = mountCard({ showLabel: true })

    expect(wrapper.find('[data-testid="goodreads-remote-label"]').text()).toContain('Le Petit Prince')
    expect(wrapper.findAllComponents({ name: 'GoodreadsRemoteMenu' })).toHaveLength(1)
  })

  describe('touch long-press', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())

    const overlay = (wrapper: ReturnType<typeof mountCard>) => wrapper.get('[data-testid="goodreads-remote-overlay"]')

    async function longPress(wrapper: ReturnType<typeof mountCard>) {
      await wrapper.get('.group').trigger('pointerdown', { pointerType: 'touch', clientX: 10, clientY: 10 })
      await vi.advanceTimersByTimeAsync(500)
      await wrapper.get('.group').trigger('pointerup', { pointerType: 'touch' })
    }

    it('reveals the hover panel on a held touch, so its buttons can be tapped, without opening the book', async () => {
      const wrapper = mountCard({ showLabel: true })

      expect(overlay(wrapper).classes()).toContain('pointer-events-none')
      await longPress(wrapper)
      await wrapper.get('[data-testid="goodreads-open"]').trigger('click')

      expect(overlay(wrapper).classes()).toContain('opacity-100')
      expect(overlay(wrapper).classes()).not.toContain('pointer-events-none')
      expect(wrapper.emitted('open')).toBeUndefined()
      await wrapper.get('[data-testid="goodreads-remote-info"]').trigger('click')
      expect(wrapper.emitted('open')).toHaveLength(1)
    })

    it('closes the revealed panel on the next tap instead of opening the book', async () => {
      const wrapper = mountCard()
      await longPress(wrapper)
      await wrapper.get('[data-testid="goodreads-open"]').trigger('click')

      await wrapper.get('[data-testid="goodreads-open"]').trigger('click')

      expect(overlay(wrapper).classes()).toContain('opacity-0')
      expect(wrapper.emitted('open')).toBeUndefined()
    })

    it('ignores a mouse press and a finger that moves, as a scroll does', async () => {
      const wrapper = mountCard()

      await wrapper.get('.group').trigger('pointerdown', { pointerType: 'mouse' })
      await vi.advanceTimersByTimeAsync(500)
      await wrapper.get('.group').trigger('pointerdown', { pointerType: 'touch', clientX: 10, clientY: 10 })
      await wrapper.get('.group').trigger('pointermove', { pointerType: 'touch', clientX: 10, clientY: 40 })
      await vi.advanceTimersByTimeAsync(500)

      expect(overlay(wrapper).classes()).toContain('opacity-0')
    })

    it("keeps the browser's own image menu from opening over the panel on a held cover", async () => {
      const wrapper = mountCard()
      const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })

      await wrapper.get('.group').trigger('pointerdown', { pointerType: 'touch', clientX: 10, clientY: 10 })
      wrapper.get('.book-cover-surface').element.dispatchEvent(event)

      expect(event.defaultPrevented).toBe(true)
    })

    it("leaves the browser's menu to a mouse, which hovers instead of holding", async () => {
      const wrapper = mountCard({ showLabel: true })
      const onCover = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      const onLabel = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })

      await wrapper.get('.group').trigger('pointerdown', { pointerType: 'mouse' })
      wrapper.get('.book-cover-surface').element.dispatchEvent(onCover)
      wrapper.get('[data-testid="goodreads-remote-label"]').element.dispatchEvent(onLabel)

      expect(onCover.defaultPrevented).toBe(false)
      expect(onLabel.defaultPrevented).toBe(false)
    })

    it('closes the panel on a later tap on the title when the browser fired no click after the hold', async () => {
      const wrapper = mountCard({ showLabel: true })
      await longPress(wrapper)
      await vi.advanceTimersByTimeAsync(2000)

      await wrapper.get('[data-testid="goodreads-open"]').trigger('click')

      expect(overlay(wrapper).classes()).toContain('pointer-events-none')
      expect(wrapper.emitted('open')).toBeUndefined()
    })

    it('leaves a held badge to its own tooltip', async () => {
      const wrapper = mountCard({}, { badges: '<span data-long-press-tip data-testid="page-badge" />' })

      const badge = wrapper.get('[data-testid="page-badge"]')
      await badge.trigger('pointerdown', { pointerType: 'touch', clientX: 10, clientY: 10 })
      await vi.advanceTimersByTimeAsync(500)
      await badge.trigger('pointerup', { pointerType: 'touch' })
      await badge.trigger('click')

      expect(overlay(wrapper).classes()).toContain('pointer-events-none')
      expect(wrapper.emitted('open')).toBeUndefined()
    })

    it('is closed again when a page kept alive is left and opened again', async () => {
      const shown = ref(true)
      const Page = defineComponent({
        setup: () => () => h(KeepAlive, () => (shown.value ? h(GoodreadsRemoteCard, { row: row(), canRequest: true }) : null)),
      })
      const wrapper = mount(Page, { global: { stubs: { GoodreadsRemoteMenu: true } } })
      const panel = () => wrapper.get('[data-testid="goodreads-remote-overlay"]')
      await wrapper.get('.group').trigger('pointerdown', { pointerType: 'touch', clientX: 10, clientY: 10 })
      await vi.advanceTimersByTimeAsync(500)
      expect(panel().classes()).toContain('opacity-100')

      shown.value = false
      await nextTick()
      shown.value = true
      await nextTick()

      expect(panel().classes()).toContain('pointer-events-none')
    })

    it('fades the badges a page puts on the cover while a held touch shows the panel, as hovering does', async () => {
      const wrapper = mountCard({}, { badges: '<span data-testid="page-badge" />' })
      const badges = () => wrapper.get('[data-testid="goodreads-remote-badges"]')

      expect(badges().classes()).toContain('group-hover:opacity-0')
      await longPress(wrapper)

      expect(badges().classes()).toContain('opacity-0')
      expect(badges().find('[data-testid="page-badge"]').exists()).toBe(true)
    })

    it('shows the info button at full size when a held touch reveals the panel, as hovering does', async () => {
      const wrapper = mountCard()
      const primary = () => wrapper.get('[data-testid="goodreads-remote-primary"]')

      expect(primary().classes()).toEqual(expect.arrayContaining(['scale-75', 'group-hover:scale-100']))
      await longPress(wrapper)

      expect(primary().classes()).toContain('scale-100')
      expect(primary().classes()).not.toContain('scale-75')
    })

    it('hides the revealed panel on a tap elsewhere, even one another card keeps to itself (its menu button)', async () => {
      const wrapper = mountCard()
      const elsewhere = document.createElement('button')
      elsewhere.addEventListener('click', (event) => event.stopPropagation())
      document.body.appendChild(elsewhere)

      await longPress(wrapper)
      expect(overlay(wrapper).classes()).toContain('opacity-100')
      elsewhere.click()
      await nextTick()

      expect(overlay(wrapper).classes()).toContain('pointer-events-none')
      elsewhere.remove()
      wrapper.unmount()
    })

    it('never reveals the panel while selecting, so it is not left open once selection ends', async () => {
      const wrapper = mountCard({ selectionMode: true })

      await longPress(wrapper)
      expect(wrapper.find('[data-testid="goodreads-remote-overlay"]').exists()).toBe(false)
      await wrapper.setProps({ selectionMode: false })

      expect(overlay(wrapper).classes()).toContain('pointer-events-none')
      expect(overlay(wrapper).classes()).not.toContain('opacity-100')
    })
  })
})
