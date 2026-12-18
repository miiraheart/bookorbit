import { describe, expect, it } from 'vitest'
import { mount, RouterLinkStub } from '@vue/test-utils'
import type { BulkRequestBatch } from '@bookorbit/types'
import { i18n } from '@/i18n'
import BulkResultSheet from '../components/BulkResultSheet.vue'

const SLOT = { template: '<div><slot /></div>' }

function batch(requestStatus: 'downloading' | 'available' | null): BulkRequestBatch {
  return {
    id: 3,
    action: 'complete',
    createdAt: '2026-12-18T10:00:00Z',
    stoppedReason: null,
    items: [
      {
        key: 'a',
        title: 'Circe',
        status: 'done',
        completionId: 9,
        halves: [
          {
            mediaKind: 'audiobook',
            outcome: 'requested',
            reason: null,
            requestId: 77,
            requestVisible: true,
            bookId: null,
            message: null,
            requestStatus,
          },
        ],
      },
    ],
  }
}

function render(read: BulkRequestBatch) {
  return mount(BulkResultSheet, {
    props: { batch: read, open: true },
    global: {
      plugins: [i18n],
      stubs: { RouterLink: RouterLinkStub, Sheet: SLOT, SheetContent: SLOT, SheetHeader: SLOT, SheetTitle: SLOT, SheetDescription: SLOT },
    },
  })
}

describe('BulkResultSheet', () => {
  it("shows where a request stands now with the request's own status badge, not the word it had when sent", () => {
    const half = render(batch('downloading')).get('[data-testid="bulk-result-half"]')
    expect(half.findComponent({ name: 'RequestStatusBadge' }).props('status')).toBe('downloading')
    expect(half.text()).not.toContain(i18n.global.t('bulkRequest.outcome.requested'))
  })

  it('keeps the word from the run when the request is not one the viewer can follow', () => {
    const half = render(batch(null)).get('[data-testid="bulk-result-half"]')
    expect(half.findComponent({ name: 'RequestStatusBadge' }).exists()).toBe(false)
    expect(half.text()).toContain(i18n.global.t('bulkRequest.outcome.requested'))
  })
})
