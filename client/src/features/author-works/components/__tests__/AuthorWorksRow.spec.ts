import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, reactive } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import type { AuthorWork, BookRequestMediaKind } from '@bookorbit/types'
import GoodreadsRemoteCard from '@/features/goodreads/components/GoodreadsRemoteCard.vue'
import { installGoodreadsMessages } from '@/features/goodreads/i18n'
import { authorWork } from '../../__tests__/fixtures'
import type { AuthorWorksState } from '../../composables/useAuthorWorks'
import { installAuthorWorksMessages } from '../../i18n'
import AuthorWorksRow from '../AuthorWorksRow.vue'

installGoodreadsMessages()
installAuthorWorksMessages()

const WORKS = [
  authorWork(),
  authorWork({
    hardcoverId: 2,
    slug: 'the-rouse',
    title: 'The Rouse',
    readers: 1,
    rating: null,
    requests: { ebook: { id: 7, status: 'searching' } },
  }),
  authorWork({ hardcoverId: 3, slug: 'details', title: 'Details', readers: 0, rating: null, minor: true }),
]

function makeState(works: AuthorWork[] = WORKS, showAll = false) {
  return reactive({
    result: null,
    loading: false,
    showAll,
    requestingSlug: null,
    readAlongRow: null,
    remote: works,
    minorCount: works.filter((work) => work.minor).length,
    visible: showAll ? works : works.filter((work) => !work.minor),
    canRequest: true,
    readAlongAccess: { allowed: true, canManage: false },
    load: vi.fn<() => Promise<void>>(),
    request: vi.fn<(work: AuthorWork, kind: BookRequestMediaKind) => Promise<void>>(),
    openReadAlong: vi.fn<(work: AuthorWork | null) => void>(),
    toggleShowAll: vi.fn<() => void>(),
  })
}

function mountRow(state: ReturnType<typeof makeState>) {
  const Empty = defineComponent({ render: () => null })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: Empty }] })
  return mount(AuthorWorksRow, {
    props: { state: state as unknown as AuthorWorksState },
    global: { plugins: [router], stubs: { GoodreadsRemoteMenu: true, ReadAlongPairPanel: true } },
  })
}

afterEach(() => vi.restoreAllMocks())

describe('AuthorWorksRow', () => {
  it('lists the works that are not owned, without the barely read ones, under its heading', () => {
    const wrapper = mountRow(makeState())

    expect(wrapper.find('h3').text()).toBe('Not in your library')
    expect(wrapper.findAll('[data-testid="author-work"]')).toHaveLength(2)
    expect(wrapper.text()).toContain('The Book of Elsewhere')
    expect(wrapper.text()).not.toContain('Details')
  })

  it('shows the Hardcover rating and readers, and no rating when nobody rated', () => {
    const stats = mountRow(makeState()).findAll('[data-testid="author-work-stats"]')

    expect(stats[0]!.text()).toContain('3.24')
    expect(stats[0]!.text()).toContain('443 readers')
    expect(stats[1]!.text()).toBe('1 reader')
  })

  it('shows the request status on a requested work and never the selection box', () => {
    const wrapper = mountRow(makeState())
    const pills = wrapper.findAll('[data-testid="goodreads-remote-pill"]')

    expect(pills[0]!.text()).toBe('Not in library')
    expect(pills[1]!.text()).not.toBe('Not in library')
    expect(wrapper.find('[data-testid="goodreads-row-select"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-testid="grid-card-hover-title"]')).toHaveLength(2)
  })

  it('offers the barely read works behind a toggle', async () => {
    const state = makeState()
    const wrapper = mountRow(state)
    const toggle = wrapper.find('[data-testid="author-works-show-all"]')

    expect(toggle.text()).toBe('Show all (1 more)')
    await toggle.trigger('click')
    expect(state.toggleShowAll).toHaveBeenCalledOnce()

    const open = mountRow(makeState(WORKS, true))
    expect(open.findAll('[data-testid="author-work"]')).toHaveLength(3)
    expect(open.find('[data-testid="author-works-show-all"]').text()).toBe('Show fewer')
  })

  it('has no toggle when every work is well read, and renders nothing with no works', () => {
    expect(
      mountRow(makeState([authorWork()]))
        .find('[data-testid="author-works-show-all"]')
        .exists(),
    ).toBe(false)
    expect(mountRow(makeState([])).find('[data-testid="author-works-remote"]').exists()).toBe(false)
  })

  it('passes a request, a read-along press and an info press on for the work', async () => {
    const state = makeState()
    const opened = vi.spyOn(window, 'open').mockReturnValue(null)
    const card = mountRow(state).findComponent(GoodreadsRemoteCard)

    card.vm.$emit('request', 'audiobook')
    card.vm.$emit('readAlong')
    card.vm.$emit('open')

    expect(state.request).toHaveBeenCalledWith(WORKS[0], 'audiobook')
    expect(state.openReadAlong).toHaveBeenCalledWith(WORKS[0])
    expect(opened).toHaveBeenCalledWith('https://hardcover.app/books/the-book-of-elsewhere', '_blank', 'noopener,noreferrer')
  })
})
