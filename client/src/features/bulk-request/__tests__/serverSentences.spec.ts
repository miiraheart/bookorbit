import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import type { BookCompletion, BulkRequestBatch } from '@bookorbit/types'
import { i18n } from '@/i18n'
import { fetchBookCompletions } from '../api/bulkRequest.api'
import BookCompletionPanel from '../components/BookCompletionPanel.vue'
import BulkResultSheet from '../components/BulkResultSheet.vue'

vi.mock('../api/bulkRequest.api', () => ({ fetchBookCompletions: vi.fn() }))

const SENTENCE = 'This book has no audiobook file'
const SLOT = { template: '<div><slot /></div>' }

const completion = {
  id: 1,
  title: 'The Keep',
  state: 'attention',
  reason: `PAIR_REFUSED: ${SENTENCE}`,
  ebook: { requestId: null, status: null, bookId: 10, visible: true },
  audiobook: { requestId: null, status: null, bookId: 20, visible: true },
  paired: false,
  readAlong: 'none',
  readAlongJobId: null,
  updatedAt: '2026-12-14T10:00:00Z',
} as unknown as BookCompletion

const batch = {
  id: 3,
  action: 'ebook',
  createdAt: '2026-12-14T10:00:00Z',
  stoppedReason: null,
  items: [
    {
      key: 'a',
      title: 'The Keep',
      status: 'done',
      completionId: null,
      halves: [{ mediaKind: 'ebook', outcome: 'failed', reason: null, requestId: null, requestVisible: false, bookId: null, message: SENTENCE }],
    },
  ],
} as unknown as BulkRequestBatch

async function panelText(locale: 'en' | 'fr'): Promise<string> {
  i18n.global.locale.value = locale
  vi.mocked(fetchBookCompletions).mockResolvedValue([completion])
  const wrapper = mount(BookCompletionPanel, { global: { plugins: [i18n], stubs: { RouterLink: RouterLinkStub } } })
  await flushPromises()
  const text = wrapper.get('[data-testid="book-completion-reason"]').text()
  wrapper.unmount()
  return text
}

function sheetText(locale: 'en' | 'fr'): string {
  i18n.global.locale.value = locale
  const wrapper = mount(BulkResultSheet, {
    props: { batch, open: true },
    global: {
      plugins: [i18n],
      stubs: { RouterLink: RouterLinkStub, Sheet: SLOT, SheetContent: SLOT, SheetHeader: SLOT, SheetTitle: SLOT, SheetDescription: SLOT },
    },
  })
  const text = wrapper.text()
  wrapper.unmount()
  return text
}

describe('sentences written by the server', () => {
  afterEach(() => {
    i18n.global.locale.value = 'en'
  })

  it('follow the translated reason of a complete book on an English page only', async () => {
    expect(await panelText('en')).toContain(SENTENCE)
    const french = await panelText('fr')
    expect(french).not.toContain(SENTENCE)
    expect(french.length).toBeGreaterThan(0)
  })

  it('show under a failed request on an English page only', () => {
    expect(sheetText('en')).toContain(SENTENCE)
    expect(sheetText('fr')).not.toContain(SENTENCE)
  })
})
