import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import type { BookCompletion, BulkRequestBatch, Locale } from '@bookorbit/types'
import type { WritableComputedRef } from 'vue'
import { i18n } from '@/i18n'
import { fetchBookCompletions } from '../api/bulkRequest.api'
import { mergeBulkRequestMessages } from '../i18n'
import BookCompletionPanel from '../components/BookCompletionPanel.vue'
import BulkResultSheet from '../components/BulkResultSheet.vue'

vi.mock('../api/bulkRequest.api', () => ({ fetchBookCompletions: vi.fn<() => Promise<BookCompletion[]>>() }))

const locale = i18n.global.locale as WritableComputedRef<Locale>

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

async function panelText(lang: Locale): Promise<string> {
  locale.value = lang
  vi.mocked(fetchBookCompletions).mockResolvedValue([completion])
  const wrapper = mount(BookCompletionPanel, { global: { plugins: [i18n], stubs: { RouterLink: RouterLinkStub } } })
  await flushPromises()
  const text = wrapper.get('[data-testid="book-completion-reason"]').text()
  wrapper.unmount()
  return text
}

function sheetText(lang: Locale): string {
  locale.value = lang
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
    locale.value = 'en'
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

describe('a complete book whose audiobook was paired with another ebook after it was asked for', () => {
  afterEach(() => {
    locale.value = 'en'
  })

  async function reasonText(lang: Locale): Promise<string> {
    mergeBulkRequestMessages(lang)
    locale.value = lang
    vi.mocked(fetchBookCompletions).mockResolvedValue([{ ...completion, reason: 'PAIR_CHANGED' }])
    const wrapper = mount(BookCompletionPanel, { global: { plugins: [i18n], stubs: { RouterLink: RouterLinkStub } } })
    await flushPromises()
    const text = wrapper.get('[data-testid="book-completion-reason"]').text()
    wrapper.unmount()
    return text
  }

  it('says the newer pair is kept and how to carry on, in English and French', async () => {
    expect(await reasonText('en')).toContain('the audiobook was paired with another ebook after this was asked for, and that newer pair is kept')
    expect(await reasonText('fr')).toContain(
      'le livre audio a été associé à un autre livre numérique après cette demande, et cette association plus récente est gardée',
    )
  })
})
