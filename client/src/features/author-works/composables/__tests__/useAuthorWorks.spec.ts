import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, ref } from 'vue'
import type { AuthorWorksResult } from '@bookorbit/types'
import { requestGoodreadsBook } from '@/features/goodreads/api/goodreads.api'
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
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn<(message: string) => void>(), error: vi.fn<(message: string) => void>() } }))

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
    requestMock.mockResolvedValue({ id: 3, status: 'pending' })

    await state.request(state.remote[0]!, 'audiobook')

    expect(requestMock).toHaveBeenCalledWith(expect.objectContaining({ key: 'the-book-of-elsewhere', providerKey: 'hardcover' }), 'fr', 'audiobook')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(state.requestingSlug).toBeNull()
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
