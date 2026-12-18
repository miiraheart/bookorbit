import { enableAutoUnmount, flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { computed, defineComponent } from 'vue'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BookCard, BookDetail, LinkedBookSummary, ReadAlongBookState } from '@bookorbit/types'
import { activateI18nLocale } from '@/i18n'

import * as pairsApi from '../../api/read-along-pairs.api'
import { mergeReadAlongMarksMessages } from '../../i18n'
import BookReadAlongAction from '../BookReadAlongAction.vue'

const view = vi.hoisted(() => ({
  enabled: true,
  states: {} as Record<number, string>,
  pairWith: {} as Record<number, number>,
  push: vi.fn<(to: unknown) => void>(),
  viewOnly: new Set<number>(),
}))

vi.mock('vue-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  useRouter: () => ({ push: view.push }),
}))
vi.mock('../../composables/useReadAlongBookStates', () => ({
  useReadAlongBookStates: () => ({
    enabled: computed(() => view.enabled),
    stateOf: (id: number) => (view.enabled ? ((view.states[id] as ReadAlongBookState | undefined) ?? null) : null),
    hasCounterpart: () => false,
    pairTarget: (id: number) => (view.enabled ? (view.pairWith[id] ?? null) : null),
  }),
}))
vi.mock('@/features/library/composables/useLibraryPermissions', () => ({
  useLibraryPermissions: () => ({
    hasLibraryPermission: (_permission: string, libraryId: number | null | undefined) => !view.viewOnly.has(libraryId ?? -1),
  }),
}))
vi.mock('../../api/read-along-pairs.api', () => ({
  fetchPairedAudiobooks: vi.fn<typeof pairsApi.fetchPairedAudiobooks>(),
  onReadAlongPairWrite: vi.fn<typeof pairsApi.onReadAlongPairWrite>(() => () => true),
}))

const api = vi.mocked(pairsApi)

const PairEbookSheetStub = defineComponent({
  name: 'PairEbookSheet',
  props: {
    open: Boolean,
    bookId: { type: Number, default: null },
    title: { type: String, default: null },
    preselect: { type: Object, default: null },
  },
  emits: ['update:open', 'changed', 'regenerate'],
  template: '<div data-test="pair-sheet" />',
})

type FileSpec = { id: number; format: string; readAlong?: boolean }

function book(files: FileSpec[], linkedBooks?: LinkedBookSummary[]): BookDetail {
  return {
    id: 10,
    title: 'Circe',
    files: files.map((file) => ({
      id: file.id,
      format: file.format,
      role: 'content',
      ...(file.readAlong ? { mediaOverlay: { available: true, durationSeconds: 3600 } } : {}),
    })),
    linkedBooks,
  } as unknown as BookDetail
}

function linked(bookId: number, mediaKind: 'audiobook' | 'ebook', status = 'present'): LinkedBookSummary {
  return {
    bookId,
    libraryId: 2,
    libraryName: 'Audio',
    title: 'Circe',
    formats: [mediaKind === 'audiobook' ? 'm4b' : 'epub'],
    mediaKind,
    status,
    isLead: false,
  }
}

const EPUB = { id: 1, format: 'epub' }
const M4B = { id: 2, format: 'm4b' }

async function render(target: BookDetail, invite = false) {
  const wrapper = mount(BookReadAlongAction, {
    props: { book: target, invite },
    global: { stubs: { RouterLink: RouterLinkStub, PairEbookSheet: PairEbookSheetStub } },
  })
  await flushPromises()
  return wrapper
}

enableAutoUnmount(afterEach)

beforeAll(() => {
  activateI18nLocale('en')
  mergeReadAlongMarksMessages('en')
})

beforeEach(() => {
  view.enabled = true
  view.states = {}
  view.pairWith = {}
  view.push.mockReset()
  view.viewOnly = new Set()
  api.fetchPairedAudiobooks.mockReset()
  api.fetchPairedAudiobooks.mockResolvedValue({ audiobooks: [] })
})

describe('BookReadAlongAction', () => {
  it('opens the read-along EPUB the book holds, even without the read-along permission', async () => {
    view.enabled = false
    const wrapper = await render(book([M4B, { id: 3, format: 'epub', readAlong: true }]))

    const action = wrapper.get('[data-test="read-along-action"]')
    expect(action.attributes('data-step')).toBe('open')
    expect(action.text()).toBe('Read along')
    expect(wrapper.getComponent(RouterLinkStub).props('to')).toEqual({ name: 'reader', params: { bookId: 10, fileId: 3 }, query: { format: 'epub' } })
    expect(api.fetchPairedAudiobooks).not.toHaveBeenCalled()
  })

  it('opens the read-along of the audiobook an ebook is paired with', async () => {
    api.fetchPairedAudiobooks.mockResolvedValue({ audiobooks: [{ bookId: 22, title: 'Circe (Unabridged)', readAlongFileId: 901, canEdit: true }] })
    const wrapper = await render(book([EPUB]))

    expect(api.fetchPairedAudiobooks).toHaveBeenCalledWith(10)
    expect(wrapper.get('[data-test="read-along-action"]').attributes('data-step')).toBe('open')
    expect(wrapper.getComponent(RouterLinkStub).props('to')).toEqual({
      name: 'reader',
      params: { bookId: 22, fileId: 901 },
      query: { format: 'epub' },
    })
  })

  it('offers to create the read-along on the paired audiobook when it has none yet', async () => {
    api.fetchPairedAudiobooks.mockResolvedValue({ audiobooks: [{ bookId: 22, title: 'Circe', readAlongFileId: null, canEdit: true }] })
    const wrapper = await render(book([EPUB]))

    const action = wrapper.get('[data-test="read-along-action"]')
    expect(action.attributes('data-step')).toBe('create')
    expect(action.text()).toBe('Create read-along')
    expect(wrapper.getComponent(RouterLinkStub).props('to')).toEqual({
      name: 'book-detail',
      params: { bookId: 22 },
      query: { tab: 'files', readAloud: 'create' },
    })
  })

  it('offers no read-along to create on a paired audiobook the person may not change', async () => {
    api.fetchPairedAudiobooks.mockResolvedValue({ audiobooks: [{ bookId: 22, title: 'Circe', readAlongFileId: null, canEdit: false }] })
    const wrapper = await render(book([EPUB]))
    expect(wrapper.find('[data-step="create"]').exists()).toBe(false)
  })

  it('offers to create on a later paired audiobook the person may change when the first is not theirs to change', async () => {
    api.fetchPairedAudiobooks.mockResolvedValue({
      audiobooks: [
        { bookId: 22, title: 'Circe', readAlongFileId: null, canEdit: false },
        { bookId: 23, title: 'Circe (other narrator)', readAlongFileId: null, canEdit: true },
      ],
    })
    const wrapper = await render(book([EPUB]))
    expect(wrapper.find('[data-step="create"]').exists()).toBe(true)
    expect(JSON.stringify(wrapper.getComponent(RouterLinkStub).props('to'))).toContain('23')
  })

  it('pairs with a later linked audiobook the person may change when the first is in a library they may only view', async () => {
    view.viewOnly = new Set([2])
    const wrapper = await render(book([EPUB], [linked(40, 'audiobook'), { ...linked(41, 'audiobook'), libraryId: 3 }]))
    await wrapper.get('[data-test="read-along-action"]').trigger('click')
    expect(wrapper.getComponent(PairEbookSheetStub).props('bookId')).toBe(41)
  })

  it('creates the read-along of a book that can make one itself, and tells the page it navigates', async () => {
    const wrapper = await render(book([EPUB, M4B]), true)

    const action = wrapper.get('[data-test="read-along-action"]')
    expect(action.attributes('data-step')).toBe('create')
    expect(action.text()).toBe('Create read-along')
    expect(wrapper.getComponent(RouterLinkStub).props('to')).toEqual({
      name: 'book-detail',
      params: { bookId: 10 },
      query: { tab: 'files', readAloud: 'create' },
    })
    await action.trigger('click')
    expect(wrapper.emitted('navigate')).toHaveLength(1)
  })

  it('shows the read-along state of a book that has no step to take', async () => {
    view.states = { 10: 'paired' }
    const wrapper = await render(book([M4B]))

    expect(wrapper.find('[data-test="read-along-action"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="media-mark-read-along"]').attributes('data-state')).toBe('paired')
    expect(wrapper.find('[data-testid="media-mark-audiobook"]').exists()).toBe(false)
  })

  it('pairs an ebook with its suggested audiobook in the pair sheet, starting on its own EPUB', async () => {
    view.states = { 10: 'pairable' }
    view.pairWith = { 10: 31 }
    const wrapper = await render(book([EPUB]))

    const action = wrapper.get('[data-test="read-along-action"]')
    expect(action.attributes('data-step')).toBe('pair')
    expect(action.text()).toBe('Set up read-along')
    expect(action.classes()).toContain('border-primary/45')
    expect(action.classes()).not.toContain('border-dashed')
    expect(wrapper.get('[data-test="read-along-pair-hint"]').text()).toBe('Pairs the text with your audiobook')
    expect(wrapper.findComponent(PairEbookSheetStub).exists()).toBe(false)

    await action.trigger('click')
    const sheet = wrapper.getComponent(PairEbookSheetStub)
    expect(sheet.props()).toMatchObject({ open: true, bookId: 31, preselect: { ebookBookId: 10, ebookFileId: 1 } })
  })

  it('pairs an audiobook with an ebook from its own record', async () => {
    view.states = { 10: 'pairable' }
    view.pairWith = { 10: 10 }
    const wrapper = await render(book([M4B]))

    const action = wrapper.get('[data-test="read-along-action"]')
    expect(action.text()).toBe('Set up read-along')
    expect(wrapper.get('[data-test="read-along-pair-hint"]').text()).toBe('Pairs the narration with your ebook')
    await action.trigger('click')
    expect(wrapper.getComponent(PairEbookSheetStub).props()).toMatchObject({ bookId: 10, preselect: null })
  })

  it('offers to pair an ebook with a linked audiobook edition the matcher did not suggest', async () => {
    const wrapper = await render(book([EPUB], [linked(40, 'audiobook')]))

    await wrapper.get('[data-test="read-along-action"]').trigger('click')
    expect(wrapper.getComponent(PairEbookSheetStub).props()).toMatchObject({ bookId: 40, preselect: { ebookBookId: 10, ebookFileId: 1 } })
  })

  it('offers no pairing with a linked audiobook in a library the person may only view', async () => {
    view.viewOnly = new Set([2])
    const wrapper = await render(book([EPUB], [linked(40, 'audiobook')]))
    expect(wrapper.find('[data-test="read-along-action"]').exists()).toBe(false)
  })

  it('offers no pairing from an audiobook record in a library the person may only view', async () => {
    view.viewOnly = new Set([7])
    const wrapper = await render({ ...book([M4B], [linked(41, 'ebook')]), libraryId: 7 })
    expect(wrapper.find('[data-test="read-along-action"]').exists()).toBe(false)
  })

  it('keeps the sheet open on the audiobook it was opened for after pairing changes the step', async () => {
    view.states = { 10: 'pairable' }
    view.pairWith = { 10: 31 }
    const wrapper = await render(book([EPUB]))
    await wrapper.get('[data-test="read-along-action"]').trigger('click')

    api.fetchPairedAudiobooks.mockResolvedValue({ audiobooks: [{ bookId: 31, title: 'Circe', readAlongFileId: null, canEdit: true }] })
    wrapper.getComponent(PairEbookSheetStub).vm.$emit('changed')
    await flushPromises()

    expect(wrapper.get('[data-test="read-along-action"]').attributes('data-step')).toBe('create')
    expect(wrapper.getComponent(PairEbookSheetStub).props()).toMatchObject({ open: true, bookId: 31 })

    wrapper.getComponent(PairEbookSheetStub).vm.$emit('regenerate', 31)
    expect(view.push).toHaveBeenCalledWith({ name: 'book-detail', params: { bookId: 31 }, query: { tab: 'files', readAloud: 'create' } })
    expect(wrapper.emitted('navigate')).toHaveLength(1)
  })

  it.each<[string, boolean, Record<number, string>, FileSpec[], LinkedBookSummary[] | undefined]>([
    ['without the read-along permission', false, {}, [EPUB], [linked(40, 'audiobook')]],
    ['for an ebook with nothing to pair', true, {}, [EPUB], undefined],
    ['for a PDF with a linked audiobook', true, {}, [{ id: 5, format: 'pdf' }], [linked(40, 'audiobook')]],
    ['for an ebook whose linked audiobook is missing', true, {}, [EPUB], [linked(40, 'audiobook', 'missing')]],
    ['for a paired book that cannot make a read-along now', true, { 10: 'paired' }, [M4B], [linked(41, 'ebook')]],
  ])('offers nothing %s', async (_label, enabled, states, files, linkedBooks) => {
    view.enabled = enabled
    view.states = states
    const wrapper = await render(book(files, linkedBooks))

    expect(wrapper.find('[data-test="read-along-action"]').exists()).toBe(false)
  })

  it('does not ask for paired audiobooks without the permission', async () => {
    view.enabled = false
    await render(book([EPUB]))

    expect(api.fetchPairedAudiobooks).not.toHaveBeenCalled()
  })

  it('offers nothing when the pair lookup fails', async () => {
    api.fetchPairedAudiobooks.mockRejectedValue(new Error('nope'))
    const wrapper = await render(book([EPUB]))

    expect(wrapper.find('[data-test="read-along-action"]').exists()).toBe(false)
  })

  it('offers no step until the paired lookup answers, so an existing pair is never offered to pair again', async () => {
    view.states = { 10: 'pairable' }
    view.pairWith = { 10: 31 }
    let answer: (value: { audiobooks: never[] }) => void = () => {}
    api.fetchPairedAudiobooks.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const wrapper = mount(BookReadAlongAction, {
      props: { book: book([EPUB]), invite: false },
      global: { stubs: { RouterLink: RouterLinkStub, PairEbookSheet: PairEbookSheetStub } },
    })
    await flushPromises()
    expect(wrapper.find('[data-test="read-along-action"]').exists()).toBe(false)

    answer({ audiobooks: [] })
    await flushPromises()
    expect(wrapper.get('[data-test="read-along-action"]').attributes('data-step')).toBe('pair')
  })

  it('shows no Pair mark when the person may not pair, since it would promise an action', async () => {
    view.states = { 10: 'pairable' }
    view.viewOnly = new Set([7])
    const wrapper = await render({ ...book([M4B], [linked(41, 'ebook')]), libraryId: 7 })

    expect(wrapper.find('[data-test="read-along-action"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="media-mark-read-along"]').exists()).toBe(false)
  })

  it('does not tell the page it navigates when a link opens in a new tab', async () => {
    const wrapper = await render(book([M4B, { id: 3, format: 'epub', readAlong: true }]))

    await wrapper.get('[data-test="read-along-action"]').trigger('click', { metaKey: true })
    expect(wrapper.emitted('navigate')).toBeUndefined()
    await wrapper.get('[data-test="read-along-action"]').trigger('click')
    expect(wrapper.emitted('navigate')).toHaveLength(1)
  })

  it('names the audiobook of a Goodreads row in the pair sheet', async () => {
    const cards = [
      { id: 10, libraryId: 1, status: 'present', title: 'Circe', files: [{ id: 1, format: 'epub', role: 'content', sizeBytes: 1 }] },
      { id: 22, libraryId: 2, status: 'present', title: 'Circe (Unabridged)', files: [{ id: 2, format: 'm4b', role: 'content', sizeBytes: 1 }] },
    ] as unknown as BookCard[]
    const wrapper = mount(BookReadAlongAction, {
      props: { cards, invite: false },
      global: { stubs: { RouterLink: RouterLinkStub, PairEbookSheet: PairEbookSheetStub } },
    })
    await flushPromises()
    await wrapper.get('[data-test="read-along-action"]').trigger('click')

    expect(wrapper.getComponent(PairEbookSheetStub).props()).toMatchObject({ bookId: 22, title: 'Circe (Unabridged)' })
  })
})
