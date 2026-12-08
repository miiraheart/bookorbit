import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, ref } from 'vue'
import type { AuthorWorksResult } from '@bookorbit/types'
import { toast } from 'vue-sonner'
import { requestGoodreadsBook } from '@/features/goodreads/api/goodreads.api'
import { ApiError } from '@/lib/api-json'
import { authorWork } from '../../__tests__/fixtures'
import { fetchAuthorWorks, type AuthorWorksSource } from '../../api/author-works.api'
import { useAuthorWorks, type AuthorWorksState } from '../useAuthorWorks'

vi.mock('../../api/author-works.api', () => ({ fetchAuthorWorks: vi.fn<typeof fetchAuthorWorks>() }))
vi.mock('@/features/goodreads/api/goodreads.api', () => ({ requestGoodreadsBook: vi.fn<typeof requestGoodreadsBook>() }))
vi.mock('@/features/auth/composables/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true, isDemoRestrictedAccount: ref(false) }),
}))
vi.mock('@/features/book-requests/composables/useRequestDestinationDefault', () => ({
  useRequestLanguageDefault: () => ({ load: vi.fn<() => Promise<boolean>>().mockResolvedValue(true), resolveLanguage: () => 'fr' }),
}))
vi.mock('vue-sonner', () => ({
  toast: { success: vi.fn<(message: string) => void>(), error: vi.fn<(message: string) => void>(), warning: vi.fn<(message: string) => void>() },
}))
const push = vi.hoisted(() => vi.fn<(to: unknown) => Promise<void>>())
vi.mock('vue-router', async (importOriginal) => ({ ...(await importOriginal<typeof import('vue-router')>()), useRouter: () => ({ push }) }))

const fetchMock = vi.mocked(fetchAuthorWorks)
const requestMock = vi.mocked(requestGoodreadsBook)

function result(works = [authorWork(), authorWork({ slug: 'owned', ownedBookIds: [5] }), authorWork({ slug: 'minor', minor: true })]): AuthorWorksResult {
  return { authorId: 1385, authorName: 'China Miéville', hardcoverAuthorId: 84797, reason: null, works }
}

async function setup(source: () => AuthorWorksSource | null = () => ({ bookId: 12 })): Promise<AuthorWorksState> {
  let state!: AuthorWorksState
  mount(
    defineComponent({
      setup() {
        state = useAuthorWorks(source)
        return () => null
      },
    }),
  )
  await flushPromises()
  return state
}

beforeEach(() => {
  fetchMock.mockReset()
  requestMock.mockReset()
  fetchMock.mockResolvedValue(result())
})

describe('useAuthorWorks', () => {
  it('keeps the works that are not owned and holds the barely read ones back', async () => {
    const state = await setup()

    expect(fetchMock).toHaveBeenCalledWith({ bookId: 12 })
    expect(state.remote.map((work) => work.slug)).toEqual(['the-book-of-elsewhere', 'minor'])
    expect(state.visible.map((work) => work.slug)).toEqual(['the-book-of-elsewhere'])
    expect(state.minorCount).toBe(1)

    state.toggleShowAll()
    expect(state.visible).toHaveLength(2)
  })

  it('files a request under the Hardcover slug in her language, then reads the list again', async () => {
    const state = await setup()
    requestMock.mockResolvedValue({ request: { id: 3, status: 'pending' }, subscribed: false, possiblyOwned: null })

    await state.request(state.remote[0]!, 'audiobook')

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'the-book-of-elsewhere', providerKey: 'hardcover' }),
      'fr',
      'audiobook',
      false,
    )
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(state.requestingSlug).toBeNull()
  })

  it('names the copy a request may duplicate, as the request form does', async () => {
    const state = await setup()
    requestMock.mockResolvedValue({ request: { id: 3, status: 'pending' }, subscribed: false, possiblyOwned: { bookId: 9, title: 'Embassytown' } })

    await state.request(state.remote[0]!, 'ebook')

    expect(vi.mocked(toast.success)).toHaveBeenLastCalledWith(expect.any(String), { description: 'You may already have this: Embassytown' })
  })

  it('says a book the server settled on the shelf is there, and asks past the check on Request anyway', async () => {
    const state = await setup()
    requestMock.mockResolvedValueOnce({ request: { id: 3, status: 'available' }, subscribed: false, possiblyOwned: null })

    await state.request(state.remote[0]!, 'ebook')

    const [message, options] = vi.mocked(toast.success).mock.lastCall as unknown as [string, { action: { label: string; onClick: () => void } }]
    expect(message).toBe('Already in your library')
    expect(options.action.label).toBe('Request anyway')

    requestMock.mockResolvedValueOnce({ request: { id: 4, status: 'pending' }, subscribed: false, possiblyOwned: null })
    options.action.onClick()
    await flushPromises()

    expect(requestMock).toHaveBeenLastCalledWith(expect.objectContaining({ key: 'the-book-of-elsewhere' }), 'fr', 'ebook', true)
  })

  it('holds a request back beside a copy that may be the book, with Open on it, and asks past the check on Request anyway', async () => {
    const state = await setup()
    vi.mocked(toast.error).mockClear()
    requestMock.mockRejectedValueOnce(new ApiError('held', 409, 'SUBMIT_POSSIBLY_OWNED', null, { mediaKind: 'ebook', bookId: 9, title: 'Embassytown' }))

    await state.request(state.remote[0]!, 'ebook')

    expect(vi.mocked(toast.error)).not.toHaveBeenCalled()
    const [message, options] = vi.mocked(toast.warning).mock.lastCall as unknown as [
      string,
      { description: string; action: { label: string; onClick: () => void }; cancel: { label: string; onClick: () => void } },
    ]
    expect(message).toBe('Not requested: you may already have this')
    expect(options.description).toBe('You may already have this: Embassytown, E-book')
    options.cancel.onClick()
    expect(push).toHaveBeenCalledWith({ name: 'book-detail', params: { bookId: 9 } })

    requestMock.mockResolvedValueOnce({ request: { id: 4, status: 'pending' }, subscribed: false, possiblyOwned: null })
    options.action.onClick()
    await flushPromises()

    expect(requestMock).toHaveBeenLastCalledWith(expect.objectContaining({ key: 'the-book-of-elsewhere' }), 'fr', 'ebook', true)
  })

  it('keeps the list when a request fails', async () => {
    const state = await setup()
    requestMock.mockRejectedValue(new Error('refused'))

    await state.request(state.remote[0]!, 'ebook')

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(state.remote).toHaveLength(2)
  })

  it('shows nothing when the list cannot be loaded, and asks nothing without a source', async () => {
    fetchMock.mockRejectedValue(new Error('offline'))
    expect((await setup()).remote).toEqual([])

    fetchMock.mockClear()
    expect((await setup(() => null)).remote).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('opens and closes the read-along panel for a work', async () => {
    const state = await setup()

    state.openReadAlong(state.remote[0]!)
    expect(state.readAlongRow).toMatchObject({ key: 'the-book-of-elsewhere', providerKey: 'hardcover' })
    state.openReadAlong(null)
    expect(state.readAlongRow).toBeNull()
  })
})
