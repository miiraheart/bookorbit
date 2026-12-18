import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'
import { Permission, type BookDetail, type BookRequestAvailability, type LinkedBookSummary } from '@bookorbit/types'

const state = vi.hoisted(() => ({
  api: vi.fn<(path: string, init?: RequestInit) => Promise<Response>>(),
  hasPermission: vi.fn<(permission: string) => boolean>(),
  showBookRequests: true,
  toastSuccess: vi.fn<(message: string, options?: { description?: string; action?: { label: string; onClick: () => void } }) => void>(),
  toastError: vi.fn<(message: string) => void>(),
  toastWarning:
    vi.fn<
      (
        message: string,
        options?: { description?: string; action?: { label: string; onClick: () => void }; cancel?: { label: string; onClick: () => void } },
      ) => void
    >(),
  push: vi.fn<(to: unknown) => Promise<void>>(),
  libraries: [] as { id: number; organizationMode: string; allowedFormats: string[]; linkNewBooksToExistingWorks?: boolean }[],
  /** Where each medium is kept: the instance default the server resolves. */
  defaults: {} as Record<string, { libraryId: number | null; libraryName: string | null; folderId: number | null }>,
}))

const progressHolder = vi.hoisted(() => ({
  ref: null as unknown as { value: Record<number, { status: string; progressPercent: number }> },
  changed: [] as (() => void)[],
}))
vi.mock('@/lib/api', () => ({ api: state.api }))
vi.mock('../composables/useBookRequestProgress', async () => {
  const { ref } = await import('vue')
  progressHolder.ref = ref({})
  return {
    useBookRequestProgress: () => ({
      progressByRequest: progressHolder.ref,
      onRequestsChanged: (listener: () => void) => progressHolder.changed.push(listener),
    }),
  }
})
vi.mock('vue-sonner', () => ({ toast: { success: state.toastSuccess, error: state.toastError, warning: state.toastWarning } }))
vi.mock('vue-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  useRouter: () => ({ push: state.push }),
}))
vi.mock('@/features/auth/composables/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: state.hasPermission, isDemoRestrictedAccount: computed(() => false) }),
}))
vi.mock('../composables/useBookRequestVisibility', () => ({
  useBookRequestVisibility: () => ({ showBookRequests: computed(() => state.showBookRequests) }),
}))
vi.mock('@/features/library/composables/useLibraries', () => ({
  useLibraries: () => ({ libraries: ref(state.libraries), fetchLibraries: async () => undefined }),
}))
vi.mock('../composables/useRequestDestinationDefault', () => ({
  useRequestDestinationDefault: () => ({
    load: async () => true,
    defaultFor: (mediaKind: string) => state.defaults[mediaKind] ?? { libraryId: null, libraryName: null, folderId: null },
  }),
}))

import BookMissingFormatRequest from '../components/BookMissingFormatRequest.vue'

function book(formats: string[], readAlong = false): BookDetail {
  return {
    id: 42,
    libraryId: 1,
    libraryName: 'Fiction',
    title: 'Dune',
    authors: [{ id: 1, name: 'Frank Herbert', sortName: null }],
    isbn10: null,
    isbn13: '9780441013593',
    seriesName: null,
    publishedYear: 1965,
    language: 'en',
    files: formats.map((format, index) => ({
      id: index + 1,
      format,
      role: 'content',
      filename: `dune.${format}`,
      ...(readAlong && format === 'epub' ? { mediaOverlay: { available: true, durationSeconds: 3600 } } : {}),
    })),
  } as unknown as BookDetail
}

function linked(bookId: number, formats: string[], status: string): LinkedBookSummary {
  return { bookId, libraryId: 2, libraryName: 'Audiobooks', title: 'Dune', formats, mediaKind: 'audiobook', status, isLead: false }
}

function json(body: unknown, ok = true): Response {
  return { ok, json: async () => body } as Response
}

const NOTHING: BookRequestAvailability = { ownedBookId: null, existingRequestId: null, existingRequestStatus: null, alreadySubscribed: false }

const server = {
  availability: NOTHING as BookRequestAvailability,
  failed: [] as unknown[],
  detail: null as unknown,
  submit: null as Response | null,
}

function respond(path: string, init?: RequestInit): Response {
  if (path === '/api/v1/book-requests/availability') return json([server.availability])
  if (path.startsWith('/api/v1/book-requests?')) return json({ items: server.failed, total: server.failed.length })
  if (path === '/api/v1/book-requests' && init?.method === 'POST') return server.submit ?? json({}, false)
  if (/^\/api\/v1\/book-requests\/\d+$/.test(path)) return server.detail ? json(server.detail) : json({}, false)
  return json({}, false)
}

function callsTo(path: string) {
  return state.api.mock.calls.filter(([called]) => called === path)
}

async function render(formats: string[], readAlong = false, extra: Partial<BookDetail> = {}) {
  const wrapper = mount(BookMissingFormatRequest, {
    props: { book: { ...book(formats, readAlong), ...extra } },
    global: { stubs: { RouterLink: RouterLinkStub } },
  })
  await flushPromises()
  return wrapper
}

function requestItem(overrides: Record<string, unknown> = {}) {
  return { id: 77, title: 'Dune', status: 'pending', targetBookId: 42, targetLibraryName: 'Fiction', mediaKind: 'audiobook', ...overrides }
}

describe('BookMissingFormatRequest', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    state.showBookRequests = true
    state.libraries = [{ id: 1, organizationMode: 'book_per_folder', allowedFormats: [] }]
    state.defaults = {
      ebook: { libraryId: 5, libraryName: 'Ebooks', folderId: 1 },
      audiobook: { libraryId: 6, libraryName: 'Audiobooks', folderId: 2 },
    }
    state.hasPermission.mockReturnValue(true)
    server.availability = NOTHING
    server.failed = []
    server.detail = null
    server.submit = null
    state.api.mockImplementation(async (path, init) => respond(path, init))
  })

  it('offers a labelled Get audiobook action for an ebook, and asks whether anybody has it already', async () => {
    const wrapper = await render(['epub'])

    expect(wrapper.get('[data-test="missing-format-action"]').text()).toBe('Get audiobook')
    const actions = wrapper
      .findAll('[data-test="missing-format-action"], [data-test="missing-format-complete"]')
      .map((node) => node.attributes('data-test'))
    expect(actions).toEqual(['missing-format-action', 'missing-format-complete'])
    const [[, init]] = callsTo('/api/v1/book-requests/availability')
    expect(JSON.parse(init!.body as string).items[0]).toMatchObject({
      title: 'Dune',
      mediaKind: 'audiobook',
      isbn13: '9780441013593',
      bookId: 42,
      language: 'en',
    })
  })

  it('says the audiobook will join this book when its library keeps one folder per book and is where audiobooks are kept', async () => {
    state.defaults.audiobook = { libraryId: 1, libraryName: 'Fiction', folderId: 2 }
    const wrapper = await render(['epub'])

    expect(wrapper.get('[data-test="missing-format-destination"]').text()).toBe('Joins this book in Fiction')
  })

  it('says the audiobook links to this book when audiobooks are kept in another library', async () => {
    const wrapper = await render(['epub'])

    expect(wrapper.get('[data-test="missing-format-destination"]').text()).toBe('Links to this book')
  })

  it.each([
    ['a loose-file library', { organizationMode: 'flat', allowedFormats: [] }],
    ['a library limited to ebook formats', { organizationMode: 'book_per_folder', allowedFormats: ['epub', 'pdf'] }],
    ['a download folder', { organizationMode: 'book_per_folder', allowedFormats: [], linkNewBooksToExistingWorks: true }],
  ])('says the audiobook links to this book from %s, even when it is where audiobooks are kept', async (_label, library) => {
    state.libraries = [{ id: 1, ...library }]
    state.defaults.audiobook = { libraryId: 1, libraryName: 'Fiction', folderId: 2 }
    const wrapper = await render(['epub'])

    expect(wrapper.get('[data-test="missing-format-destination"]').text()).toBe('Links to this book')
  })

  it('says it links when the library is not one this person can see', async () => {
    state.libraries = []
    const wrapper = await render(['epub'])

    expect(wrapper.get('[data-test="missing-format-destination"]').text()).toBe('Links to this book')
  })

  it('does not ask for an audiobook when the EPUB already carries its narration', async () => {
    const wrapper = await render(['epub'], true)

    expect(wrapper.find('[role="group"]').exists()).toBe(false)
    expect(state.api).not.toHaveBeenCalled()
  })

  it('still asks for an audiobook beside a plain EPUB', async () => {
    const wrapper = await render(['epub', 'pdf'], false)

    expect(wrapper.get('[data-test="missing-format-action"]').attributes('aria-label')).toBe('Get audiobook')
  })

  it('offers the ebook an audiobook is missing', async () => {
    const wrapper = await render(['m4b'])

    expect(wrapper.get('[data-test="missing-format-action"]').text()).toBe('Get e-book')
  })

  it.each(['cbz', 'cbr', 'cb7', 'CBZ'])('recognizes %s as the non-audio half', async (format) => {
    const wrapper = await render([format])
    expect(wrapper.get('[data-test="missing-format-action"]').text()).toBe('Get audiobook')
    const [[, init]] = callsTo('/api/v1/book-requests/availability')
    expect(JSON.parse(init!.body as string).items[0]).toMatchObject({ mediaKind: 'audiobook' })
  })

  it('requests the format for this book, then shows the request status and where it lands', async () => {
    const wrapper = await render(['epub'])
    server.submit = json({ request: requestItem(), subscribed: false })

    await wrapper.get('[data-test="missing-format-action"]').trigger('click')
    await flushPromises()

    const [[, init]] = state.api.mock.calls.filter(([path, call]) => path === '/api/v1/book-requests' && call?.method === 'POST')
    expect(JSON.parse(init!.body as string)).toMatchObject({
      mediaKind: 'audiobook',
      targetBookId: 42,
      fromBookPage: true,
      title: 'Dune',
      language: 'en',
    })
    expect(state.toastSuccess).toHaveBeenCalledWith('Request submitted')
    expect(wrapper.get('[data-test="missing-format-status"]').text()).toContain('Audiobook request: Pending')
    expect(wrapper.get('[data-test="missing-format-destination"]').text()).toBe('Joins this book in Fiction')
    expect(wrapper.find('[data-test="missing-format-action"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="missing-format-complete"]').exists()).toBe(false)

    progressHolder.ref.value = { 77: { status: 'downloading', progressPercent: 42 } }
    await flushPromises()
    expect(wrapper.get('[data-test="missing-format-status"]').text()).toContain('Audiobook request: Downloading 42%')
    progressHolder.ref.value = {}
    expect(wrapper.findComponent(RouterLinkStub).props('to')).toMatchObject({ name: 'book-request-detail', params: { id: 77 } })
  })

  it('files one request on a double click: the action is disabled while the first is on its way', async () => {
    const wrapper = await render(['epub'])
    let answer: (response: Response) => void = () => undefined
    state.api.mockImplementation(async (path, init) =>
      path === '/api/v1/book-requests' && init?.method === 'POST' ? new Promise<Response>((resolve) => (answer = resolve)) : respond(path, init),
    )
    const action = wrapper.get('[data-test="missing-format-action"]')

    const first = action.trigger('click')
    const second = action.trigger('click')
    await Promise.all([first, second])

    expect(action.attributes('disabled')).toBeDefined()
    answer(json({ request: requestItem(), subscribed: false }))
    await flushPromises()

    expect(state.api.mock.calls.filter(([path, call]) => path === '/api/v1/book-requests' && call?.method === 'POST')).toHaveLength(1)
    expect(state.toastSuccess).toHaveBeenCalledTimes(1)
    expect(state.toastError).not.toHaveBeenCalled()
  })

  it('says a request that does not join the book links to it', async () => {
    const wrapper = await render(['m4b'])
    server.submit = json({ request: requestItem({ id: 78, targetBookId: null, targetLibraryName: 'Ebooks' }), subscribed: false })

    await wrapper.get('[data-test="missing-format-action"]').trigger('click')
    await flushPromises()

    expect(state.toastSuccess).toHaveBeenCalledWith('Request submitted')
    expect(wrapper.get('[data-test="missing-format-destination"]').text()).toBe('Links to this book')
    expect(wrapper.findComponent(RouterLinkStub).props('to')).toMatchObject({ name: 'book-request-detail', params: { id: 78 } })
  })

  it('reads the status of a request this person already follows', async () => {
    server.availability = { ...NOTHING, existingRequestId: 77, existingRequestStatus: 'pending', alreadySubscribed: true }
    server.detail = requestItem({ status: 'downloading' })
    const wrapper = await render(['epub'])

    expect(wrapper.get('[data-test="missing-format-status"]').text()).toContain('Audiobook request: Downloading')
    expect(wrapper.find('[data-test="missing-format-action"]').exists()).toBe(false)
  })

  it('reads the followed request again when requests change, so its status moves on without a reload', async () => {
    server.availability = { ...NOTHING, existingRequestId: 77, existingRequestStatus: 'searching', alreadySubscribed: true }
    server.detail = requestItem({ status: 'searching' })
    const wrapper = await render(['epub'])
    expect(wrapper.get('[data-test="missing-format-status"]').text()).toContain('Audiobook request: Searching')

    server.detail = requestItem({ status: 'downloading' })
    for (const listener of progressHolder.changed) listener()
    await flushPromises()

    expect(wrapper.get('[data-test="missing-format-status"]').text()).toContain('Audiobook request: Downloading')
  })

  it('falls back to the availability status when the request cannot be read', async () => {
    server.availability = { ...NOTHING, existingRequestId: 77, existingRequestStatus: 'searching', alreadySubscribed: true }
    const wrapper = await render(['epub'])

    expect(wrapper.get('[data-test="missing-format-status"]').text()).toContain('Audiobook request: Searching')
  })

  it('offers to request again after this person’s last request for the book failed', async () => {
    server.failed = [requestItem({ id: 90, status: 'failed', targetBookId: 13 }), requestItem({ id: 91, status: 'failed' })]
    const wrapper = await render(['epub'])

    expect(wrapper.get('[data-test="missing-format-status"]').text()).toContain('Audiobook request: Failed')
    const action = wrapper.get('[data-test="missing-format-action"]')
    expect(action.text()).toBe('Request again')
    expect(action.attributes('aria-label')).toBe('Request the audiobook again')
    expect(wrapper.findComponent(RouterLinkStub).props('to')).toMatchObject({ name: 'book-request-detail', params: { id: 91 } })

    const [[listPath]] = state.api.mock.calls.filter(([path]) => path.startsWith('/api/v1/book-requests?'))
    expect(new URLSearchParams(listPath.split('?')[1]).get('status')).toBe('failed')

    server.submit = json({ request: requestItem({ id: 92 }), subscribed: false })
    await action.trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-test="missing-format-status"]').text()).toContain('Audiobook request: Pending')
  })

  it('ignores a failed request for another book', async () => {
    server.failed = [requestItem({ id: 90, status: 'failed', targetBookId: 13 })]
    const wrapper = await render(['epub'])

    expect(wrapper.get('[data-test="missing-format-action"]').text()).toBe('Get audiobook')
  })

  it('says the translated reason when the server refuses', async () => {
    const wrapper = await render(['epub'])
    server.submit = json({ errorCode: 'SUBMIT_TARGET_BOOK_HAS_MEDIUM', message: 'That book already has a audiobook' }, false)

    await wrapper.get('[data-test="missing-format-action"]').trigger('click')
    await flushPromises()

    expect(state.toastError).toHaveBeenCalledWith('Could not submit that request', { description: 'That book already has this format' })
  })

  it('offers to join a request somebody else already made', async () => {
    server.availability = { ...NOTHING, existingRequestId: 9, existingRequestStatus: 'pending' }
    const wrapper = await render(['epub'])

    expect(wrapper.text()).toContain('Requested by someone else')
    expect(wrapper.get('[data-test="missing-format-action"]').text()).toBe('Add me too')
    expect(wrapper.get('[data-test="missing-format-action"]').attributes('aria-label')).toBe('Join the audiobook request')
  })

  it('offers Open request on the request a submission joined', async () => {
    server.availability = { ...NOTHING, existingRequestId: 9, existingRequestStatus: 'pending' }
    const wrapper = await render(['epub'])
    server.submit = json({ request: requestItem({ id: 9 }), subscribed: true })

    await wrapper.get('[data-test="missing-format-action"]').trigger('click')
    await flushPromises()

    const [message, options] = state.toastSuccess.mock.calls[0]!
    expect(message).toBe('Added you to the existing request')
    expect(options?.action?.label).toBe('Open request')
    options!.action!.onClick()
    expect(state.push).toHaveBeenCalledWith({ name: 'book-request-detail', params: { id: 9 }, query: { tab: 'mine' } })
  })

  it('says In your library only when the server is certain, naming the linked edition library', async () => {
    server.availability = { ...NOTHING, ownedBookId: 7 }
    const wrapper = await render(['epub'], false, { linkedBooks: [linked(7, ['m4b'], 'present')] })

    expect(wrapper.get('[data-test="missing-format-status"]').text()).toContain('Audiobook in your library, in Audiobooks')
    expect(wrapper.getComponent(RouterLinkStub).props('to')).toEqual({ name: 'book-detail', params: { bookId: 7 } })
    expect(wrapper.find('[data-test="missing-format-action"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="missing-format-complete"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="missing-format-hint"]').exists()).toBe(false)
  })

  it('lets the status and the hint wrap to a second line in a narrow box, rather than cutting off the key word', async () => {
    server.availability = { ...NOTHING, ownedBookId: 7 }
    const owned = await render(['epub'], false, { linkedBooks: [linked(7, ['m4b'], 'present')] })
    server.availability = { ...NOTHING, possiblyOwnedBookId: 7 }
    const possibly = await render(['epub'], false, { linkedBooks: [linked(7, ['m4b'], 'present')] })

    for (const line of [owned.get('[data-test="missing-format-status"] span'), possibly.get('[data-test="missing-format-hint"] span')]) {
      expect(line.classes()).toContain('line-clamp-2')
      expect(line.classes()).not.toContain('truncate')
    }
  })

  it('keeps a small Get another copy beside an owned audiobook, which asks past the library check', async () => {
    server.availability = { ...NOTHING, ownedBookId: 7 }
    const wrapper = await render(['epub'], false, { linkedBooks: [linked(7, ['m4b'], 'present')] })
    server.submit = json({ request: requestItem(), subscribed: false })

    const another = wrapper.get('[data-test="missing-format-another"]')
    expect(another.text()).toBe('Get another copy')
    expect(another.attributes('aria-label')).toBe('Get another copy of the audiobook')
    await another.trigger('click')
    await flushPromises()

    const [post] = state.api.mock.calls.filter(([path, call]) => path === '/api/v1/book-requests' && call?.method === 'POST')
    expect(JSON.parse(post![1]!.body as string)).toMatchObject({ requestAnyway: true, targetBookId: 42, mediaKind: 'audiobook' })
    expect(state.toastSuccess).toHaveBeenLastCalledWith('Request submitted')
    expect(wrapper.find('[data-test="missing-format-another"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="missing-format-status"]').text()).not.toContain('in your library')
  })

  it('follows the copy she asked for anyway, rather than hiding it behind the owned one, when the page is opened again', async () => {
    server.availability = { ownedBookId: 7, existingRequestId: 77, existingRequestStatus: 'pending', alreadySubscribed: true }
    server.detail = requestItem()
    const wrapper = await render(['epub'], false, { linkedBooks: [linked(7, ['m4b'], 'present')] })

    expect(wrapper.find('[data-test="missing-format-another"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="missing-format-status"]').text()).not.toContain('in your library')
    expect(wrapper.getComponent(RouterLinkStub).props('to')).toEqual({ name: 'book-request-detail', params: { id: 77 }, query: { tab: 'mine' } })
  })

  it('keeps the request beside a linked edition the server is not certain of, such as one in another language', async () => {
    server.availability = { ...NOTHING, possiblyOwnedBookId: 7 }
    const wrapper = await render(['epub'], false, { linkedBooks: [linked(7, ['m4b'], 'present')] })

    expect(callsTo('/api/v1/book-requests/availability')).toHaveLength(1)
    expect(wrapper.get('[data-test="missing-format-hint"]').text()).toContain('You may already have the audiobook')
    expect(wrapper.getComponent(RouterLinkStub).props('to')).toEqual({ name: 'book-detail', params: { bookId: 7 } })
    expect(wrapper.get('[data-test="missing-format-action"]').text()).toBe('Get audiobook')
    expect(wrapper.find('[data-test="missing-format-status"]').exists()).toBe(false)
  })

  it('holds the request back beside a copy that may already be this format, with Open on it and Request anyway', async () => {
    const wrapper = await render(['epub'])
    server.submit = json(
      { errorCode: 'SUBMIT_POSSIBLY_OWNED', errorMeta: { mediaKind: 'audiobook', bookId: 2466, title: 'A Very Large Expanse of Sea' } },
      false,
    )

    await wrapper.get('[data-test="missing-format-action"]').trigger('click')
    await flushPromises()

    expect(state.toastError).not.toHaveBeenCalled()
    const [message, options] = state.toastWarning.mock.calls[0]!
    expect(message).toBe('Not requested: you may already have this')
    expect(options?.description).toBe('A Very Large Expanse of Sea, Audiobook')
    expect(options?.cancel?.label).toBe('Open')
    options!.cancel!.onClick()
    expect(state.push).toHaveBeenCalledWith({ name: 'book-detail', params: { bookId: 2466 } })

    server.submit = json({ request: requestItem({ id: 80 }), subscribed: false })
    expect(options?.action?.label).toBe('Request anyway')
    options!.action!.onClick()
    await flushPromises()

    const posts = state.api.mock.calls.filter(([path, call]) => path === '/api/v1/book-requests' && call?.method === 'POST')
    expect(posts).toHaveLength(2)
    expect(JSON.parse(posts[0]![1]!.body as string)).not.toHaveProperty('requestAnyway')
    expect(JSON.parse(posts[1]![1]!.body as string)).toMatchObject({ requestAnyway: true, targetBookId: 42 })
    expect(state.toastSuccess).toHaveBeenLastCalledWith('Request submitted')
  })

  it('offers Request anyway when the server settles the request on a copy it is certain of', async () => {
    const wrapper = await render(['epub'])
    server.submit = json({ request: requestItem({ status: 'available', targetBookId: null }), subscribed: false })

    await wrapper.get('[data-test="missing-format-action"]').trigger('click')
    await flushPromises()

    const [message, options] = state.toastSuccess.mock.calls[0]!
    expect(message).toBe('Already in your library')
    expect(options?.action?.label).toBe('Request anyway')

    server.submit = json({ request: requestItem({ id: 79 }), subscribed: false })
    options!.action!.onClick()
    await flushPromises()

    const posts = state.api.mock.calls.filter(([path, call]) => path === '/api/v1/book-requests' && call?.method === 'POST')
    expect(posts).toHaveLength(2)
    expect(JSON.parse(posts[0]![1]!.body as string)).not.toHaveProperty('requestAnyway')
    expect(JSON.parse(posts[1]![1]!.body as string)).toMatchObject({ requestAnyway: true, targetBookId: 42 })
    expect(state.toastSuccess).toHaveBeenLastCalledWith('Request submitted')
  })

  it('still offers the request when the linked edition is missing or holds another format', async () => {
    const wrapper = await render(['epub'], false, { linkedBooks: [linked(7, ['m4b'], 'missing'), linked(8, ['pdf'], 'present')] })

    expect(wrapper.get('[data-test="missing-format-action"]').text()).toBe('Get audiobook')
    expect(callsTo('/api/v1/book-requests/availability')).toHaveLength(1)
  })

  it.each([
    ['a book holding both formats', ['epub', 'm4b'], true, true],
    ['a comic holding audio too', ['cbz', 'mp3'], true, true],
    ['somebody without request access', ['epub'], false, true],
    ['somebody who hid requests', ['epub'], true, false],
  ])('stays out of the way for %s', async (_label, formats, permitted, visible) => {
    state.hasPermission.mockReturnValue(permitted)
    state.showBookRequests = visible

    const wrapper = await render(formats)

    expect(wrapper.find('[role="group"]').exists()).toBe(false)
    expect(state.api).not.toHaveBeenCalled()
  })

  it('offers Get complete only to somebody who may also make read-alongs', async () => {
    expect((await render(['epub'])).find('[data-testid="get-complete"]').exists()).toBe(true)

    state.hasPermission.mockImplementation((permission) => permission === Permission.BookRequestAccess)
    const wrapper = await render(['epub'])

    expect(wrapper.get('[data-test="missing-format-action"]').text()).toBe('Get audiobook')
    expect(wrapper.find('[data-testid="get-complete"]').exists()).toBe(false)
  })
})
