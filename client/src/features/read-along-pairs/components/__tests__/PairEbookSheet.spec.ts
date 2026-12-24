import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { ApiError } from '@/lib/api-json'
import PairEbookSheet from '../PairEbookSheet.vue'
import * as pairsApi from '../../api/read-along-pairs.api'
import { candidate, candidates, pair } from '../../__tests__/fixtures'

vi.mock('../../api/read-along-pairs.api', () => ({
  fetchCandidates: vi.fn<typeof pairsApi.fetchCandidates>(),
  pairEbook: vi.fn<typeof pairsApi.pairEbook>(),
  unpairEbook: vi.fn<typeof pairsApi.unpairEbook>(),
  dismissCandidate: vi.fn<typeof pairsApi.dismissCandidate>(),
  undismissCandidate: vi.fn<typeof pairsApi.undismissCandidate>(),
  deleteReadAlongFile: vi.fn<typeof pairsApi.deleteReadAlongFile>(),
}))

const api = vi.mocked(pairsApi)
const passThrough = { template: '<div><slot /></div>' }
const confirmStub = {
  props: ['open', 'title', 'description', 'confirmLabel'],
  emits: ['confirm', 'cancel'],
  template: `<div v-if="open" data-testid="confirm-stub"><p>{{ title }} {{ description }}</p>
    <button data-testid="confirm-yes" @click="$emit('confirm')">{{ confirmLabel }}</button>
    <button data-testid="confirm-no" @click="$emit('cancel')">no</button></div>`,
}
const other = () => candidate({ ebookBookId: 2699, ebookFileId: 12218, title: 'Circe (other)', tier: 'likely', otherCopies: [] })

async function mountSheet(props: Record<string, unknown> = {}) {
  const wrapper = mount(PairEbookSheet, {
    props: { open: true, bookId: 2238, title: 'Circe (Unabridged)', ...props },
    global: {
      stubs: {
        Sheet: passThrough,
        SheetContent: passThrough,
        SheetHeader: passThrough,
        SheetTitle: passThrough,
        SheetDescription: passThrough,
        ConfirmDialog: confirmStub,
      },
    },
  })
  await flushPromises()
  return wrapper
}

describe('PairEbookSheet', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.fetchCandidates.mockResolvedValue(candidates())
    api.pairEbook.mockResolvedValue({ pair: pair(), readAlongStale: false })
    api.dismissCandidate.mockResolvedValue({ dismissedEbookBookIds: [2614] })
    api.undismissCandidate.mockResolvedValue({ dismissedEbookBookIds: [] })
    api.deleteReadAlongFile.mockResolvedValue()
  })

  it('lists the ranked candidates with their other copies and starts on the best one', async () => {
    const wrapper = await mountSheet()

    expect(api.fetchCandidates).toHaveBeenCalledWith(2238, { q: undefined, showDismissed: true })
    expect(wrapper.get('[data-testid="pair-candidate-2614"]').text()).toContain('Circe')
    expect(wrapper.get('[data-testid="pair-copies-2614"]').text()).toContain('Readarr legacy')
    expect((wrapper.get('[data-testid="pair-candidate-select-11728"]').element as HTMLInputElement).checked).toBe(true)

    await wrapper.get('[data-testid="pair-candidate-select-20457"]').setValue(true)
    await wrapper.get('[data-testid="pair-save"]').trigger('click')
    await flushPromises()
    expect(api.pairEbook).toHaveBeenCalledWith(2238, { ebookBookId: 5639, ebookFileId: 20457 })
    expect(wrapper.emitted('changed')).toHaveLength(1)
    expect(wrapper.emitted('update:open')).toEqual([[false]])
  })

  it('dismisses the selected candidate, reloads, and never saves the dismissed one', async () => {
    const wrapper = await mountSheet()
    api.fetchCandidates.mockResolvedValue(candidates({ candidates: [other()], dismissedEbookBookIds: [2614], dismissed: [candidate()] }))

    await wrapper.get('[data-testid="pair-dismiss-2614"]').trigger('click')
    await flushPromises()
    expect(api.dismissCandidate).toHaveBeenCalledWith(2238, 2614)
    expect(api.fetchCandidates).toHaveBeenCalledTimes(2)

    await wrapper.get('[data-testid="pair-save"]').trigger('click')
    await flushPromises()
    expect(api.pairEbook).toHaveBeenCalledWith(2238, { ebookBookId: 2699, ebookFileId: 12218 })
  })

  it('shows dismissed ebooks on request and suggests one again', async () => {
    api.fetchCandidates.mockResolvedValue(candidates({ candidates: [], dismissedEbookBookIds: [2614], dismissed: [candidate()] }))
    const wrapper = await mountSheet()

    expect(wrapper.find('[data-testid="pair-dismissed"]').exists()).toBe(false)
    await wrapper.get('[data-testid="pair-show-dismissed"]').setValue(true)
    expect(wrapper.get('[data-testid="pair-dismissed"]').text()).toContain('Circe')
    expect(wrapper.find('[data-testid="pair-dismissed"] [data-testid="pair-candidate-select-11728"]').exists()).toBe(false)

    await wrapper.get('[data-testid="pair-undismiss-2614"]').trigger('click')
    await flushPromises()
    expect(api.undismissCandidate).toHaveBeenCalledWith(2238, 2614)
  })

  it('changes a pair and can dismiss the old ebook in the same save', async () => {
    api.fetchCandidates.mockResolvedValue(candidates({ pair: pair(), pairState: 'ok', candidates: [candidate(), other()] }))
    const wrapper = await mountSheet()

    expect(wrapper.get('[data-testid="pair-current"]').text()).toContain('Circe')
    expect(wrapper.find('[data-testid="pair-dismiss-previous"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="pair-save"]').attributes('disabled')).toBeDefined()

    await wrapper.get('[data-testid="pair-candidate-select-12218"]').setValue(true)
    await wrapper.get('[data-testid="pair-dismiss-previous"]').setValue(true)
    await wrapper.get('[data-testid="pair-save"]').trigger('click')
    await flushPromises()
    expect(api.pairEbook).toHaveBeenCalledWith(2238, { ebookBookId: 2699, ebookFileId: 12218, dismissPrevious: true, language: 'en' })
  })

  it('saves a change of language alone on the paired ebook', async () => {
    api.fetchCandidates.mockResolvedValue(candidates({ pair: pair(), pairState: 'ok', candidates: [candidate(), other()] }))
    const wrapper = await mountSheet()
    expect(wrapper.get('[data-testid="pair-save"]').attributes('disabled')).toBeDefined()

    await wrapper.get('[data-testid="pair-language"]').setValue('fr')
    expect(wrapper.get('[data-testid="pair-save"]').attributes('disabled')).toBeUndefined()
    await wrapper.get('[data-testid="pair-save"]').trigger('click')
    await flushPromises()
    expect(api.pairEbook).toHaveBeenCalledWith(2238, { ebookBookId: 2614, ebookFileId: 11728, language: 'fr' })
  })

  it('keeps Save off when Auto would store the language the pair already has', async () => {
    api.fetchCandidates.mockResolvedValue(candidates({ pair: pair(), pairState: 'ok', pairAutoLanguage: 'en', candidates: [candidate(), other()] }))
    const wrapper = await mountSheet()

    await wrapper.get('[data-testid="pair-language"]').setValue('')
    expect(wrapper.get('[data-testid="pair-save"]').attributes('disabled')).toBeDefined()
    await wrapper.get('[data-testid="pair-language"]').setValue('fr')
    expect(wrapper.get('[data-testid="pair-save"]').attributes('disabled')).toBeUndefined()
    await wrapper.get('[data-testid="pair-language"]').setValue('')
    await wrapper.get('[data-testid="pair-save"]').trigger('click')
    await flushPromises()
    expect(api.pairEbook).not.toHaveBeenCalled()
  })

  it('saves Auto when it would clear the stored language', async () => {
    api.fetchCandidates.mockResolvedValue(candidates({ pair: pair(), pairState: 'ok', pairAutoLanguage: null, candidates: [candidate(), other()] }))
    const wrapper = await mountSheet()

    await wrapper.get('[data-testid="pair-language"]').setValue('')
    expect(wrapper.get('[data-testid="pair-save"]').attributes('disabled')).toBeUndefined()
    await wrapper.get('[data-testid="pair-save"]').trigger('click')
    await flushPromises()
    expect(api.pairEbook).toHaveBeenCalledWith(2238, { ebookBookId: 2614, ebookFileId: 11728 })
  })

  it('offers to regenerate after a change of language alone', async () => {
    api.fetchCandidates.mockResolvedValue(candidates({ pair: pair(), pairState: 'ok', pairAutoLanguage: 'en', candidates: [candidate(), other()] }))
    api.pairEbook.mockResolvedValue({ pair: pair({ language: 'fr' }), readAlongStale: true })
    const wrapper = await mountSheet()

    await wrapper.get('[data-testid="pair-language"]').setValue('fr')
    await wrapper.get('[data-testid="pair-save"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="pair-stale"]').exists()).toBe(true)
    await wrapper.get('[data-testid="pair-regenerate"]').trigger('click')
    expect(wrapper.emitted('regenerate')).toEqual([[2238]])
  })

  it('asks to regenerate when the audiobook holds a read-along from another ebook', async () => {
    api.pairEbook.mockResolvedValue({ pair: pair(), readAlongStale: true })
    const wrapper = await mountSheet()

    await wrapper.get('[data-testid="pair-save"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="pair-stale"]').exists()).toBe(true)
    expect(wrapper.emitted('update:open')).toBeUndefined()

    await wrapper.get('[data-testid="pair-regenerate"]').trigger('click')
    expect(wrapper.emitted('regenerate')).toEqual([[2238]])
  })

  it('never lets a load from an earlier opening undo the language picked after reopening', async () => {
    let first!: (value: ReturnType<typeof candidates>) => void
    api.fetchCandidates.mockReturnValueOnce(new Promise((resolve) => (first = resolve)))
    const wrapper = await mountSheet()
    await wrapper.setProps({ open: false })
    api.fetchCandidates.mockResolvedValueOnce(
      candidates({ pair: pair({ audiobookBookId: 2240 }), pairState: 'ok', candidates: [candidate(), other()] }),
    )
    await wrapper.setProps({ open: true, bookId: 2240 })
    await flushPromises()

    await wrapper.get('[data-testid="pair-language"]').setValue('fr')
    first(candidates({ pair: pair({ language: 'de' }), pairState: 'ok' }))
    await flushPromises()

    expect((wrapper.get('[data-testid="pair-language"]').element as HTMLSelectElement).value).toBe('fr')
    expect(wrapper.get('[data-testid="pair-save"]').attributes('disabled')).toBeUndefined()
  })

  it('drops a search typed just before closing, so the next opening starts on the stored pair with no filter', async () => {
    api.fetchCandidates.mockResolvedValue(candidates({ pair: pair({ language: 'fr' }), pairState: 'ok', candidates: [candidate(), other()] }))
    const wrapper = await mountSheet()
    await wrapper.get('[data-testid="pair-search"]').setValue('other')
    await wrapper.setProps({ open: false })
    let reopened!: (value: ReturnType<typeof candidates>) => void
    api.fetchCandidates.mockReturnValueOnce(new Promise((resolve) => (reopened = resolve)))
    await wrapper.setProps({ open: true })

    await new Promise((resolve) => setTimeout(resolve, 350))
    reopened(candidates({ pair: pair({ language: 'fr' }), pairState: 'ok', candidates: [candidate(), other()] }))
    await flushPromises()

    expect(api.fetchCandidates).toHaveBeenLastCalledWith(2238, { q: undefined, showDismissed: true })
    expect((wrapper.get('[data-testid="pair-language"]').element as HTMLSelectElement).value).toBe('fr')
    expect((wrapper.get('[data-testid="pair-candidate-select-11728"]').element as HTMLInputElement).checked).toBe(true)
  })

  it('names the new ebook in the header once a change leaves a read-along to rebuild, and drops that notice on unpair', async () => {
    api.fetchCandidates.mockResolvedValue(candidates({ pair: pair(), pairState: 'ok', candidates: [candidate(), other()] }))
    api.pairEbook.mockResolvedValue({ pair: pair({ ebookBookId: 2699, ebookFileId: 12218 }), readAlongStale: true })
    const wrapper = await mountSheet()
    expect(wrapper.get('[data-testid="pair-current"]').text()).toContain('Circe')

    api.fetchCandidates.mockResolvedValue(
      candidates({ pair: pair({ ebookBookId: 2699, ebookFileId: 12218 }), pairState: 'ok', candidates: [candidate(), other()] }),
    )
    await wrapper.get('[data-testid="pair-candidate-select-12218"]').setValue(true)
    await wrapper.get('[data-testid="pair-save"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="pair-stale"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="pair-current"]').text()).toContain('Circe (other)')

    api.unpairEbook.mockResolvedValue({ removed: pair(), readAlongs: [], canDeleteReadAlong: true })
    api.fetchCandidates.mockResolvedValue(candidates({ candidates: [candidate(), other()] }))
    await wrapper.get('[data-testid="pair-unpair"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="pair-stale"]').exists()).toBe(false)
  })

  it('keeps naming the paired ebook while a search hides it from the list', async () => {
    api.fetchCandidates.mockResolvedValue(candidates({ pair: pair(), pairState: 'ok', candidates: [candidate(), other()] }))
    const wrapper = await mountSheet()
    api.fetchCandidates.mockResolvedValue(candidates({ pair: pair(), pairState: 'ok', candidates: [other()] }))

    await wrapper.get('[data-testid="pair-search"]').setValue('other')
    await new Promise((resolve) => setTimeout(resolve, 350))
    await flushPromises()

    expect(api.fetchCandidates).toHaveBeenLastCalledWith(2238, { q: 'other', showDismissed: true })
    expect(wrapper.get('[data-testid="pair-current"]').text()).toContain('Circe')
    expect(wrapper.get('[data-testid="pair-current"]').text()).not.toContain('2614')
  })

  it('unpairs, then deletes the read-along only when asked', async () => {
    api.fetchCandidates.mockResolvedValueOnce(candidates({ pair: pair(), pairState: 'ok' }))
    api.unpairEbook.mockResolvedValue({
      removed: pair(),
      readAlongs: [{ fileId: 9001, filename: 'Circe.readaloud.epub' }],
      canDeleteReadAlong: true,
    })
    const wrapper = await mountSheet()

    await wrapper.get('[data-testid="pair-unpair"]').trigger('click')
    await flushPromises()
    expect(api.unpairEbook).toHaveBeenCalledWith(2238)
    expect(wrapper.get('[data-testid="unpair-offer"]').text()).toContain('Circe.readaloud.epub')
    expect(api.deleteReadAlongFile).not.toHaveBeenCalled()

    await wrapper.get('[data-testid="unpair-delete-read-along"]').trigger('click')
    await flushPromises()
    expect(api.deleteReadAlongFile).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="confirm-stub"]').text()).toContain('Circe.readaloud.epub')

    await wrapper.get('[data-testid="confirm-yes"]').trigger('click')
    await flushPromises()
    expect(api.deleteReadAlongFile).toHaveBeenCalledWith(9001)
    expect(wrapper.find('[data-testid="unpair-offer"]').exists()).toBe(false)
  })

  it('deletes nothing when the person backs out of the confirmation', async () => {
    api.fetchCandidates.mockResolvedValueOnce(candidates({ pair: pair(), pairState: 'ok' }))
    api.unpairEbook.mockResolvedValue({ removed: pair(), readAlongs: [{ fileId: 9001, filename: 'Circe.readaloud.epub' }], canDeleteReadAlong: true })
    const wrapper = await mountSheet()
    await wrapper.get('[data-testid="pair-unpair"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="unpair-delete-read-along"]').trigger('click')
    await wrapper.get('[data-testid="confirm-no"]').trigger('click')
    await flushPromises()
    expect(api.deleteReadAlongFile).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="confirm-stub"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="unpair-offer"]').exists()).toBe(true)
  })

  it('asks again only for what is left after a partial failure', async () => {
    api.fetchCandidates.mockResolvedValueOnce(candidates({ pair: pair(), pairState: 'ok' }))
    api.unpairEbook.mockResolvedValue({
      removed: pair(),
      readAlongs: [
        { fileId: 9001, filename: 'Circe.readaloud.epub' },
        { fileId: 9002, filename: 'Circe (2).readaloud.epub' },
      ],
      canDeleteReadAlong: true,
    })
    api.deleteReadAlongFile.mockResolvedValueOnce().mockRejectedValueOnce(new Error('disk busy'))
    const wrapper = await mountSheet()
    await wrapper.get('[data-testid="pair-unpair"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="unpair-delete-read-along"]').trigger('click')
    await wrapper.get('[data-testid="confirm-yes"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="unpair-offer"] [role="alert"]').exists()).toBe(true)

    await wrapper.get('[data-testid="unpair-delete-read-along"]').trigger('click')
    expect(wrapper.get('[data-testid="confirm-stub"]').text()).not.toContain('Circe.readaloud.epub,')
    await wrapper.get('[data-testid="confirm-yes"]').trigger('click')
    await flushPromises()
    expect(api.deleteReadAlongFile.mock.calls.map(([id]) => id)).toEqual([9001, 9002, 9002])
    expect(wrapper.find('[data-testid="unpair-offer"]').exists()).toBe(false)
  })

  it('never claims a file was deleted when the server refused, a 404 included, and keeps the offer', async () => {
    api.fetchCandidates.mockResolvedValueOnce(candidates({ pair: pair(), pairState: 'ok' }))
    api.unpairEbook.mockResolvedValue({ removed: pair(), readAlongs: [{ fileId: 9001, filename: 'Circe.readaloud.epub' }], canDeleteReadAlong: true })
    api.deleteReadAlongFile.mockRejectedValueOnce(new ApiError('Not found', 404, null, null))
    const wrapper = await mountSheet()
    await wrapper.get('[data-testid="pair-unpair"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="unpair-delete-read-along"]').trigger('click')
    await wrapper.get('[data-testid="confirm-yes"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="unpair-offer"] [role="alert"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="unpair-offer"]').exists()).toBe(true)
  })

  it('keeps the read-along when the person says so, and never offers delete without the permission', async () => {
    api.fetchCandidates.mockResolvedValueOnce(candidates({ pair: pair(), pairState: 'ok' }))
    api.unpairEbook.mockResolvedValue({
      removed: pair(),
      readAlongs: [{ fileId: 9001, filename: 'Circe.readaloud.epub' }],
      canDeleteReadAlong: false,
    })
    const wrapper = await mountSheet()

    await wrapper.get('[data-testid="pair-unpair"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="unpair-delete-read-along"]').exists()).toBe(false)
    await wrapper.get('[data-testid="unpair-keep-read-along"]').trigger('click')
    expect(wrapper.find('[data-testid="unpair-offer"]').exists()).toBe(false)
    expect(api.deleteReadAlongFile).not.toHaveBeenCalled()
  })

  it('only shows the pair to someone who may not change it, with no action the server would refuse', async () => {
    api.fetchCandidates.mockResolvedValue(candidates({ pair: pair(), pairState: 'ok', canEdit: false }))
    const wrapper = await mountSheet()

    expect(wrapper.find('[data-testid="pair-current"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="pair-view-only"]').text()).toContain('edit access to the audiobook')
    for (const id of ['pair-unpair', 'pair-save', 'pair-search', 'pair-candidates', 'pair-language', 'pair-dismiss-2614']) {
      expect(wrapper.find(`[data-testid="${id}"]`).exists()).toBe(false)
    }
  })

  it('says a view-only audiobook with no pair needs edit access, and claims no pair', async () => {
    api.fetchCandidates.mockResolvedValue(candidates({ pair: null, canEdit: false }))
    const wrapper = await mountSheet()
    const line = wrapper.get('[data-testid="pair-view-only"]').text()
    expect(line).toContain('edit access')
    expect(line).not.toContain('You can see this pair')
  })

  it('says when the pair could not be read, and reads it again on Retry', async () => {
    api.fetchCandidates.mockRejectedValueOnce(new Error('Server error'))
    const wrapper = await mountSheet()
    expect(wrapper.get('[data-testid="pair-load-error"]').text()).toContain('Server error')

    api.fetchCandidates.mockResolvedValue(candidates({ pair: pair({ language: 'fr' }), pairState: 'ok' }))
    await wrapper.get('[data-testid="pair-load-error"] button').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="pair-load-error"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="pair-current"]').exists()).toBe(true)
    expect((wrapper.get('[data-testid="pair-language"]').element as HTMLSelectElement).value).toBe('fr')
    await wrapper.get('[data-testid="pair-language"]').setValue('de')
    expect(wrapper.get('[data-testid="pair-save"]').attributes('disabled')).toBeUndefined()
  })

  it('shows no edit control before it knows the person may change the pair', async () => {
    api.fetchCandidates.mockReturnValue(new Promise(() => undefined))
    const wrapper = await mountSheet()
    for (const id of ['pair-save', 'pair-search', 'pair-language', 'pair-unpair']) {
      expect(wrapper.find(`[data-testid="${id}"]`).exists()).toBe(false)
    }
  })

  it('starts on a preselected ebook the matcher did not list', async () => {
    api.fetchCandidates.mockResolvedValue(candidates({ candidates: [] }))
    const wrapper = await mountSheet({ preselect: { ebookBookId: 4000, ebookFileId: 4001 } })

    expect(wrapper.find('[data-testid="pair-preselected"]').exists()).toBe(true)
    await wrapper.get('[data-testid="pair-save"]').trigger('click')
    await flushPromises()
    expect(api.pairEbook).toHaveBeenCalledWith(2238, { ebookBookId: 4000, ebookFileId: 4001 })
  })
})
