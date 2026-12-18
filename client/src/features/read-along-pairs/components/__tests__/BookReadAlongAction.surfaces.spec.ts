import { flushPromises, mount, RouterLinkStub, type VueWrapper } from '@vue/test-utils'
import { computed, defineComponent } from 'vue'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BookCard, BookDetail, LinkedBookSummary, ReadAlongBookState, ReadAlongPairedAudiobook } from '@bookorbit/types'
import { activateI18nLocale } from '@/i18n'
import { jsonResponse, makeCapability } from '@/features/read-aloud/__tests__/fixtures'

import * as pairsApi from '../../api/read-along-pairs.api'
import { mergeReadAlongMarksMessages } from '../../i18n'
import BookReadAlongAction from '../BookReadAlongAction.vue'

/**
 * The book page and the quick view describe a book as a BookDetail; a Goodreads book and the
 * Discover sheet describe it as the library copies of its row. The same situation must give the
 * same read-along step either way.
 */
const view = vi.hoisted(() => ({
  right: true,
  demo: false,
  states: {} as Record<number, string>,
  pairWith: {} as Record<number, number>,
  viewOnly: new Set<number>(),
  paired: {} as Record<number, ReadAlongPairedAudiobook[]>,
  invitable: new Set<number>(),
  api: vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(),
}))

vi.mock('vue-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  useRouter: () => ({ push: vi.fn<(to: unknown) => void>() }),
}))
vi.mock('@/lib/api', () => ({ api: view.api }))
vi.mock('@/features/auth/composables/usePermissions', async () => {
  const { computed: vueComputed } = await import('vue')
  return {
    usePermissions: () => ({
      hasPermission: () => view.right,
      isDemoRestrictedAccount: vueComputed(() => view.demo),
    }),
  }
})
vi.mock('../../composables/useReadAlongBookStates', () => ({
  useReadAlongBookStates: () => {
    const enabled = computed(() => view.right && !view.demo)
    return {
      enabled,
      stateOf: (id: number) => (enabled.value ? ((view.states[id] as ReadAlongBookState | undefined) ?? null) : null),
      hasCounterpart: () => false,
      pairTarget: (id: number) => (enabled.value ? (view.pairWith[id] ?? null) : null),
    }
  },
}))
vi.mock('@/features/library/composables/useLibraryPermissions', () => ({
  useLibraryPermissions: () => ({
    hasLibraryPermission: (_permission: string, libraryId: number | null | undefined) =>
      view.right && libraryId != null && !view.viewOnly.has(libraryId),
  }),
}))
vi.mock('../../api/read-along-pairs.api', () => ({
  fetchPairedAudiobooks: vi.fn<typeof pairsApi.fetchPairedAudiobooks>(),
  onReadAlongPairWrite: vi.fn<typeof pairsApi.onReadAlongPairWrite>(() => () => true),
}))

const pairs = vi.mocked(pairsApi)

const PairEbookSheetStub = defineComponent({
  name: 'PairEbookSheet',
  props: {
    open: Boolean,
    bookId: { type: Number, default: null },
    title: { type: String, default: null },
    preselect: { type: Object, default: null },
  },
  emits: ['update:open', 'changed', 'regenerate'],
  template: '<div />',
})

type FileSpec = { id: number; format: string; readAlong?: boolean }
type Record_ = { id: number; libraryId: number; files: FileSpec[] }

const EBOOK_LIBRARY = 1
const AUDIO_LIBRARY = 2

function files(specs: FileSpec[]) {
  return specs.map((file) => ({
    id: file.id,
    format: file.format,
    role: 'content',
    sizeBytes: 100,
    ...(file.readAlong ? { mediaOverlay: { available: true, durationSeconds: 3600 } } : {}),
  }))
}

function isAudio(record: Record_): boolean {
  return record.files.some((file) => file.format === 'm4b')
}

function linkedOf(record: Record_): LinkedBookSummary {
  const audio = isAudio(record)
  return {
    bookId: record.id,
    libraryId: record.libraryId,
    libraryName: audio ? 'Audio' : 'Ebooks',
    title: 'Circe',
    formats: record.files.map((file) => file.format),
    mediaKind: audio ? 'audiobook' : 'ebook',
    status: 'present',
    isLead: false,
  }
}

/** The record as its own book page sees it: its files, and the row's other copies as linked editions. */
function asDetail(record: Record_, others: Record_[]): BookDetail {
  return {
    id: record.id,
    libraryId: record.libraryId,
    title: 'Circe',
    files: files(record.files),
    linkedBooks: others.map(linkedOf),
  } as unknown as BookDetail
}

function asCard(record: Record_): BookCard {
  return { id: record.id, libraryId: record.libraryId, status: 'present', title: 'Circe', files: files(record.files) } as unknown as BookCard
}

type Seen = { step: 'none' } | { step: 'open' | 'create'; to: unknown } | { step: 'pair'; audiobookId: number | null; preselect: unknown }

async function observe(wrapper: VueWrapper): Promise<Seen> {
  const action = wrapper.find('[data-test="read-along-action"]')
  if (!action.exists()) return { step: 'none' }
  const step = action.attributes('data-step') as 'open' | 'create' | 'pair'
  if (step === 'pair') {
    await action.trigger('click')
    const sheet = wrapper.getComponent(PairEbookSheetStub)
    return { step, audiobookId: sheet.props('bookId'), preselect: sheet.props('preselect') }
  }
  return { step, to: wrapper.getComponent(RouterLinkStub).props('to') }
}

async function render(props: { book: BookDetail } | { cards: BookCard[] }): Promise<Seen> {
  const wrapper = mount(BookReadAlongAction, {
    props,
    global: { stubs: { RouterLink: RouterLinkStub, PairEbookSheet: PairEbookSheetStub } },
  })
  await flushPromises()
  const seen = await observe(wrapper)
  wrapper.unmount()
  return seen
}

/** The step on the book page of `page` and on the copies of the whole row. */
async function stepsOf(page: Record_, row: Record_[]): Promise<{ detail: Seen; copies: Seen }> {
  const detail = await render({
    book: asDetail(
      page,
      row.filter((record) => record !== page),
    ),
  })
  const copies = await render({ cards: row.map(asCard) })
  return { detail, copies }
}

const both = (seen: Seen) => ({ detail: seen, copies: seen })

const reader = (bookId: number, fileId: number) => ({ name: 'reader', params: { bookId, fileId }, query: { format: 'epub' } })
const create = (bookId: number) => ({ name: 'book-detail', params: { bookId }, query: { tab: 'files', readAloud: 'create' } })

const EBOOK: Record_ = { id: 10, libraryId: EBOOK_LIBRARY, files: [{ id: 1, format: 'epub' }] }
const AUDIO: Record_ = { id: 22, libraryId: AUDIO_LIBRARY, files: [{ id: 2, format: 'm4b' }] }
const BUILT_AUDIO: Record_ = {
  ...AUDIO,
  files: [
    { id: 2, format: 'm4b' },
    { id: 901, format: 'epub', readAlong: true },
  ],
}
const BOTH: Record_ = {
  id: 10,
  libraryId: EBOOK_LIBRARY,
  files: [
    { id: 1, format: 'epub' },
    { id: 2, format: 'm4b' },
  ],
}

beforeAll(() => {
  activateI18nLocale('en')
  mergeReadAlongMarksMessages('en')
})

beforeEach(() => {
  view.right = true
  view.demo = false
  view.states = {}
  view.pairWith = {}
  view.viewOnly = new Set()
  view.paired = {}
  view.invitable = new Set()
  pairs.fetchPairedAudiobooks.mockReset()
  pairs.fetchPairedAudiobooks.mockImplementation(async (ebookBookId) => ({ audiobooks: view.paired[ebookBookId] ?? [] }))
  view.api.mockReset()
  view.api.mockImplementation(async (input) => {
    const bookId = Number(/books\/(\d+)\/read-aloud/.exec(String(input))?.[1])
    return jsonResponse(view.invitable.has(bookId) ? makeCapability() : makeCapability({ eligible: false, reason: 'no_epub' }))
  })
})

describe('the read-along step is the same from a book and from its copies', () => {
  it('opens the narrated EPUB a record holds', async () => {
    const own: Record_ = {
      id: 10,
      libraryId: EBOOK_LIBRARY,
      files: [
        { id: 2, format: 'm4b' },
        { id: 3, format: 'epub', readAlong: true },
      ],
    }
    expect(await stepsOf(own, [own])).toEqual(both({ step: 'open', to: reader(10, 3) }))
  })

  it('opens the narrated EPUB that sits on the ebook copy', async () => {
    const narrated: Record_ = { ...EBOOK, files: [{ id: 1, format: 'epub', readAlong: true }] }
    expect(await stepsOf(narrated, [narrated, AUDIO])).toEqual(both({ step: 'open', to: reader(10, 1) }))
  })

  it('creates the read-along of one record that holds both formats and has none yet', async () => {
    view.invitable = new Set([10])
    expect(await stepsOf(BOTH, [BOTH])).toEqual(both({ step: 'create', to: create(10) }))
  })

  it('opens the read-along built for a pair', async () => {
    view.paired = { 10: [{ bookId: 22, title: 'Circe', readAlongFileId: 901, canEdit: true }] }
    expect(await stepsOf(EBOOK, [EBOOK, BUILT_AUDIO])).toEqual(both({ step: 'open', to: reader(22, 901) }))
  })

  it('creates the read-along of a pair that has none yet, for a person who may change the audiobook', async () => {
    view.paired = { 10: [{ bookId: 22, title: 'Circe', readAlongFileId: null, canEdit: true }] }
    expect(await stepsOf(EBOOK, [EBOOK, AUDIO])).toEqual(both({ step: 'create', to: create(22) }))
  })

  it('offers nothing on a pair the person may not change', async () => {
    view.paired = { 10: [{ bookId: 22, title: 'Circe', readAlongFileId: null, canEdit: false }] }
    expect(await stepsOf(EBOOK, [EBOOK, AUDIO])).toEqual(both({ step: 'none' }))
  })

  it('pairs a suggested pair, starting on the ebook copy plain EPUB', async () => {
    view.states = { 10: 'pairable' }
    view.pairWith = { 10: 22 }
    expect(await stepsOf(EBOOK, [EBOOK, AUDIO])).toEqual(both({ step: 'pair', audiobookId: 22, preselect: { ebookBookId: 10, ebookFileId: 1 } }))
  })

  it('pairs the other edition the matcher did not suggest, when the person may change it', async () => {
    expect(await stepsOf(EBOOK, [EBOOK, AUDIO])).toEqual(both({ step: 'pair', audiobookId: 22, preselect: { ebookBookId: 10, ebookFileId: 1 } }))
  })

  it('offers nothing for a stale pair the lookup no longer resolves', async () => {
    view.states = { 10: 'paired', 22: 'paired' }
    expect(await stepsOf(EBOOK, [EBOOK, AUDIO])).toEqual(both({ step: 'none' }))
  })

  it('offers no pairing with an audiobook in a library the person may only view', async () => {
    view.viewOnly = new Set([AUDIO_LIBRARY])
    expect(await stepsOf(EBOOK, [EBOOK, AUDIO])).toEqual(both({ step: 'none' }))
  })

  it('offers nothing without the read-along right, and asks for no pair', async () => {
    view.right = false
    expect(await stepsOf(EBOOK, [EBOOK, AUDIO])).toEqual(both({ step: 'none' }))
    expect(pairs.fetchPairedAudiobooks).not.toHaveBeenCalled()
  })

  it('offers nothing to a demo account, and asks for nothing', async () => {
    view.demo = true
    view.invitable = new Set([10, 22])
    expect(await stepsOf(EBOOK, [EBOOK, AUDIO])).toEqual(both({ step: 'none' }))
    expect(pairs.fetchPairedAudiobooks).not.toHaveBeenCalled()
    expect(view.api).not.toHaveBeenCalled()
  })

  it('opens a read-along held by another edition only from the copies, since a linked edition carries no files', async () => {
    const narrated: Record_ = { ...EBOOK, files: [{ id: 1, format: 'epub', readAlong: true }] }
    const fromAudiobookPage = await render({ book: asDetail(AUDIO, [narrated]) })
    const fromCopies = await render({ cards: [narrated, AUDIO].map(asCard) })

    expect(fromCopies).toEqual({ step: 'open', to: reader(10, 1) })
    expect(fromAudiobookPage).toEqual({ step: 'pair', audiobookId: 22, preselect: null })
  })

  it('pairs the same audiobook from the audiobook page, without the EPUB a linked edition cannot name', async () => {
    expect(await render({ book: asDetail(AUDIO, [EBOOK]) })).toEqual({ step: 'pair', audiobookId: 22, preselect: null })
    expect(await render({ cards: [EBOOK, AUDIO].map(asCard) })).toEqual({
      step: 'pair',
      audiobookId: 22,
      preselect: { ebookBookId: 10, ebookFileId: 1 },
    })
  })
})
