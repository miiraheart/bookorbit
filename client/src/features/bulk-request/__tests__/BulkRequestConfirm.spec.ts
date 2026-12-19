import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { BulkRequestPreview } from '@bookorbit/types'
import { i18n } from '@/i18n'
import BulkRequestConfirm from '../components/BulkRequestConfirm.vue'
import type { BulkRequestConfirmation } from '../composables/useBulkRequestRun'

const SLOT = { template: '<div><slot /></div>' }
const stubs = { DialogRoot: SLOT, DialogPortal: SLOT, DialogOverlay: true, DialogContent: SLOT, DialogTitle: SLOT, DialogDescription: SLOT }

function preview(overrides: Partial<BulkRequestPreview> = {}): BulkRequestPreview {
  return { books: 3, formats: ['ebook', 'audiobook'], autoApproved: false, toRequest: 4, alreadyAsked: 0, onShelf: [], ...overrides }
}

function render(confirmation: BulkRequestConfirmation | null) {
  return mount(BulkRequestConfirm, { props: { confirmation }, global: { plugins: [i18n], stubs } })
}

describe('BulkRequestConfirm', () => {
  it('mounts no dialog until a run asks for one, so a card menu never carries an idle dialog', () => {
    expect(render(null).findComponent({ name: 'ConfirmDialog' }).exists()).toBe(false)
  })

  it('says how many books, which formats, and that they wait for approval', () => {
    const text = render({ action: 'both', items: [], preview: preview() }).text()
    expect(text).toContain('Request 3 books?')
    expect(text).toContain('4 requests for the ebook and the audiobook.')
    expect(text).toContain('They wait for approval before any search starts.')
  })

  it('says when they skip approval and go straight to search and download, and names formats someone already asked for', () => {
    const text = render({ action: 'ebook', items: [], preview: preview({ autoApproved: true, formats: ['ebook'], alreadyAsked: 2 }) }).text()
    expect(text).toContain('They skip approval: search and download start at once.')
    expect(text).toContain('2 already asked for by someone, so not asked again.')
  })

  it('lists the copies a complete links with apart from the ones that only may be this book, which it neither asks for nor links', () => {
    const wrapper = render({
      action: 'complete',
      items: [],
      preview: preview({
        onShelf: [
          { key: 'a', title: 'Circe', mediaKind: 'audiobook', bookId: 4, certain: true },
          { key: 'b', title: 'The Keep', mediaKind: 'ebook', bookId: 5, certain: false },
        ],
      }),
    })
    expect(wrapper.text()).toContain('Get 3 books complete?')
    expect(wrapper.get('[data-testid="bulk-confirm-on-shelf"]').text()).toContain('Already on the shelf: these will be linked with the copy there.')
    expect(wrapper.findAll('[data-testid="bulk-confirm-on-shelf"] li').map((row) => row.text())).toEqual(['Circe (audiobook)'])
    expect(wrapper.get('[data-testid="bulk-confirm-maybe"]').text()).toContain(
      'May already be on the shelf, so not asked for or linked: check these.',
    )
    expect(wrapper.findAll('[data-testid="bulk-confirm-maybe"] li').map((row) => row.text())).toEqual(['The Keep (ebook)'])
  })

  it('emits confirm and cancel', async () => {
    const wrapper = render({ action: 'both', items: [], preview: preview() })
    const buttons = wrapper.findAll('button')
    await buttons[1]!.trigger('click')
    await buttons[0]!.trigger('click')
    expect(wrapper.emitted('confirm')).toHaveLength(1)
    expect(wrapper.emitted('cancel')).toHaveLength(1)
  })
})
