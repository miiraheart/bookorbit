import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, watch } from 'vue'
import type { GoodreadsReadSyncState } from '@bookorbit/types'
import { i18n } from '@/i18n'

const api = vi.hoisted(() => ({
  fetch: vi.fn<() => Promise<unknown>>(),
  confirm: vi.fn<(ids: number[]) => Promise<unknown>>(),
  off: vi.fn<() => Promise<unknown>>(),
  toast: { success: vi.fn<(message: string) => void>(), error: vi.fn<(message: string) => void>() },
}))

vi.mock('../../api/goodreads.api', () => ({
  fetchGoodreadsReadSync: api.fetch,
  confirmGoodreadsReadSync: api.confirm,
  turnOffGoodreadsReadSync: api.off,
}))
vi.mock('vue-sonner', () => ({ toast: api.toast }))

import GoodreadsReadSyncSheet from '../GoodreadsReadSyncSheet.vue'
import { GOODREADS_MESSAGE_ROOT, installGoodreadsMessages } from '../../i18n'

installGoodreadsMessages()
const gt = (key: string, params: Record<string, unknown> = {}) => i18n.global.t(`${GOODREADS_MESSAGE_ROOT}.${key}`, params)

/** The real sheet teleports into an overlay; this keeps its content and footer in the tree. */
const FormSheetStub = defineComponent({
  props: { open: Boolean, submitLabel: String, submitDisabled: Boolean },
  emits: ['submit', 'opened', 'update:open'],
  setup(props, { emit, slots }) {
    watch(
      () => props.open,
      (open) => open && emit('opened'),
      { immediate: true },
    )
    return () =>
      props.open
        ? h('div', [
            slots.default?.(),
            slots['footer-start']?.(),
            h('button', { 'data-testid': 'sheet-submit', disabled: props.submitDisabled, onClick: () => emit('submit') }, props.submitLabel),
          ])
        : null
  },
})

function state(change: Partial<GoodreadsReadSyncState> = {}): GoodreadsReadSyncState {
  return {
    state: 'pending',
    confirmedAt: null,
    toMark: [
      { bookId: 1, title: 'Project Hail Mary', goodreadsTitle: 'Project Hail Mary', setOn: null },
      { bookId: 2, title: 'The Poppy War', goodreadsTitle: 'The Poppy War (The Poppy War, #1)', setOn: null },
    ],
    setByHand: [
      { bookId: 3, title: 'Piranesi', goodreadsTitle: 'Piranesi', setOn: '2026-11-29T10:00:00.000Z' },
      { bookId: 4, title: 'Fourth Wing', goodreadsTitle: 'Fourth Wing', setOn: '2026-11-29T10:00:00.000Z' },
    ],
    log: [],
    ...change,
  }
}

async function mountSheet() {
  const wrapper = mount(GoodreadsReadSyncSheet, { props: { open: true, gt }, global: { stubs: { FormSheet: FormSheetStub } } })
  await flushPromises()
  return wrapper
}

describe('GoodreadsReadSyncSheet', () => {
  it('previews what Confirm marks and keeps the copies set to unread by hand apart, unticked', async () => {
    api.fetch.mockResolvedValue(state())
    const wrapper = await mountSheet()
    expect(wrapper.find('[data-testid="goodreads-read-sync-state"]').text()).toContain('Not on yet')
    expect(wrapper.find('[data-testid="goodreads-read-sync-to-mark"]').text()).toContain('The Poppy War (The Poppy War, #1)')
    expect(wrapper.find('[data-testid="goodreads-read-sync-by-hand"]').text()).toContain('2 copies set to unread by hand')
    expect(wrapper.find('[data-testid="sheet-submit"]').text()).toBe('Mark 2 copies read')
    expect(api.confirm).not.toHaveBeenCalled()
  })

  it('marks the copies to mark plus the ticked ones on Confirm, and tells the page', async () => {
    api.fetch.mockResolvedValue(state())
    api.confirm.mockResolvedValue({ marked: 3, state: state({ state: 'on', confirmedAt: '2026-12-18T10:00:00.000Z', toMark: [], setByHand: [] }) })
    const wrapper = await mountSheet()
    await wrapper.find('[data-testid="goodreads-read-sync-tick-3"]').setValue(true)
    expect(wrapper.find('[data-testid="sheet-submit"]').text()).toBe('Mark 3 copies read')
    await wrapper.find('[data-testid="sheet-submit"]').trigger('click')
    await flushPromises()
    expect(api.confirm).toHaveBeenCalledWith([3])
    expect(api.toast.success).toHaveBeenCalledWith('Marked 3 copies read. Read sync on.')
    expect(wrapper.emitted('changed')).toHaveLength(1)
    expect(wrapper.find('[data-testid="goodreads-read-sync-state"]').text()).toContain('On since')
  })

  it('ticks and unticks every copy set by hand at once', async () => {
    api.fetch.mockResolvedValue(state())
    const wrapper = await mountSheet()
    await wrapper.find('[data-testid="goodreads-read-sync-tick-all"]').trigger('click')
    expect(wrapper.find('[data-testid="sheet-submit"]').text()).toBe('Mark 4 copies read')
    await wrapper.find('[data-testid="goodreads-read-sync-tick-all"]').trigger('click')
    expect(wrapper.find('[data-testid="sheet-submit"]').text()).toBe('Mark 2 copies read')
  })

  it('shows what it marked, and turns off while on', async () => {
    const on = state({
      state: 'on',
      confirmedAt: '2026-12-18T10:00:00.000Z',
      toMark: [],
      setByHand: [],
      log: [{ bookId: 1, title: 'Project Hail Mary', from: null, to: 'read', trigger: 'sync', at: '2026-12-18T11:00:00.000Z' }],
    })
    api.fetch.mockResolvedValue(on)
    api.off.mockResolvedValue({ ...on, state: 'off' })
    const wrapper = await mountSheet()
    expect(wrapper.find('[data-testid="goodreads-read-sync-log"]').text()).toContain('Was no status')
    expect(wrapper.find('[data-testid="goodreads-read-sync-log"]').text()).toContain('After a sync')
    expect(wrapper.find('[data-testid="sheet-submit"]').attributes('disabled')).toBeDefined()
    await wrapper.find('[data-testid="goodreads-read-sync-off"]').trigger('click')
    await flushPromises()
    expect(api.off).toHaveBeenCalled()
    expect(wrapper.find('[data-testid="goodreads-read-sync-state"]').text()).toContain('Off')
  })
})
