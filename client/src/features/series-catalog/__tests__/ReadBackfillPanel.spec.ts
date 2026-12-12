import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { ReadBackfillReport, ReadSyncState } from '@bookorbit/types'
import { i18n } from '@/i18n'
import { installSeriesCatalogMessages } from '../i18n'
import ReadBackfillPanel from '../components/ReadBackfillPanel.vue'

vi.mock('@/components/ui/sheet', async () => {
  const { defineComponent, h } = await import('vue')
  const Pass = defineComponent({ setup: (_props, { slots }) => () => h('div', slots.default?.()) })
  return { Sheet: Pass, SheetContent: Pass, SheetDescription: Pass, SheetHeader: Pass, SheetTitle: Pass }
})
vi.mock('../api/seriesCatalog.api', () => ({
  runReadBackfill: vi.fn<(dryRun: boolean) => Promise<ReadBackfillReport>>(),
  fetchReadSync: vi.fn<() => Promise<ReadSyncState>>(() => Promise.resolve({ enabled: null, changes: [] })),
}))

import { runReadBackfill } from '../api/seriesCatalog.api'

const report = (dryRun: boolean): ReadBackfillReport => ({
  dryRun,
  shelfItems: 2,
  matched: 2,
  unmatched: 0,
  unchanged: 0,
  changes: [
    { bookId: 1, title: 'Piranesi', goodreadsShelf: 'read', from: 'unread', to: 'read', finishedAt: null, matchedBy: 'goodreads_id' },
    { bookId: 2, title: 'Tin Man', goodreadsShelf: 'read', from: 'unread', to: 'read', finishedAt: null, matchedBy: 'goodreads_id' },
  ],
})

describe('ReadBackfillPanel', () => {
  it('shows the dry run first and applies only after a confirm', async () => {
    installSeriesCatalogMessages()
    const run = vi.mocked(runReadBackfill)
    run.mockImplementation((dryRun) => Promise.resolve(report(dryRun)))
    const wrapper = mount(ReadBackfillPanel, { global: { plugins: [i18n] } })
    await wrapper.get('[data-testid="read-backfill-open"]').trigger('click')
    await flushPromises()
    expect(run).toHaveBeenCalledWith(true)
    expect(wrapper.text()).toContain('Piranesi')

    await wrapper.get('[data-testid="read-backfill-apply"]').trigger('click')
    expect(run).not.toHaveBeenCalledWith(false)
    expect(wrapper.find('[data-testid="read-backfill-confirm"]').exists()).toBe(true)

    await wrapper.get('[data-testid="read-backfill-confirm-apply"]').trigger('click')
    await flushPromises()
    expect(run).toHaveBeenCalledWith(false)
    expect(wrapper.emitted('applied')).toHaveLength(1)
  })
})
