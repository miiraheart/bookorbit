import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CompanionEntry as Entry, StoryGuidesAppInfo } from '@bookorbit/types'
import type * as CompanionApi from '../api/companion.api'

const mocks = vi.hoisted(() => ({ storyGuides: { building: true, served: true } as StoryGuidesAppInfo | null }))

vi.mock('@/features/settings/composables/useAppInfo', async () => {
  const { ref } = await import('vue')
  return { useAppInfo: () => ({ storyGuides: ref(mocks.storyGuides) }) }
})

vi.mock('../api/companion.api', () => ({ getCompanionEntry: vi.fn<typeof CompanionApi.getCompanionEntry>() }))

import { getCompanionEntry } from '../api/companion.api'
import CompanionEntry from './CompanionEntry.vue'

const stubs = { RouterLink: { props: ['to'], template: '<a data-testid="companion-entry" :data-to="JSON.stringify(to)"><slot /></a>' } }

async function mountEntry(entry: Entry | null, linkOnly = false) {
  vi.mocked(getCompanionEntry).mockResolvedValue(entry)
  const wrapper = mount(CompanionEntry, { props: { bookId: 7, linkOnly }, global: { stubs } })
  await flushPromises()
  return wrapper
}

function entry(change: Partial<Entry>): Entry {
  return { bookId: 7, state: 'ready', cut: { kind: 'whole', reason: 'marked-read' }, pendingJump: null, canManage: false, ...change }
}

describe('CompanionEntry', () => {
  beforeEach(() => {
    mocks.storyGuides = { building: true, served: true }
    vi.mocked(getCompanionEntry).mockReset()
  })

  it('links a book with a guide to its Constellations', async () => {
    const wrapper = await mountEntry(entry({}))
    const link = wrapper.get('[data-testid="companion-entry"]')
    expect(JSON.parse(link.attributes('data-to') ?? '{}')).toEqual({ name: 'book-constellations', params: { bookId: 7 } })
    expect(link.text()).toContain('Who is who and what happened in this book')
  })

  it('asks her to set where she is before showing anything', async () => {
    const wrapper = await mountEntry(entry({ cut: { kind: 'none', reason: 'position-unknown' } }))
    expect(wrapper.text()).toContain('Set where you are')
  })

  it('shows a book without a guide only to someone who can make one', async () => {
    expect((await mountEntry(entry({ state: 'no-guide' }))).find('[data-testid="companion-entry"]').exists()).toBe(false)
    expect((await mountEntry(entry({ state: 'no-guide', canManage: true }))).text()).toContain('Needs a story guide first')
  })

  it('is only a link to what is there on surfaces outside the library', async () => {
    expect((await mountEntry(entry({ state: 'no-guide', canManage: true }), true)).find('[data-testid="companion-entry"]').exists()).toBe(false)
    expect((await mountEntry(entry({ state: 'building', canManage: true }), true)).find('[data-testid="companion-entry"]').exists()).toBe(false)
    expect((await mountEntry(entry({}), true)).find('[data-testid="companion-entry"]').exists()).toBe(true)
  })

  it('stays away for audio only books and when the server serves no guides', async () => {
    expect((await mountEntry(entry({ state: 'audio-only', canManage: true }))).find('[data-testid="companion-entry"]').exists()).toBe(false)
    mocks.storyGuides = { building: false, served: false }
    vi.mocked(getCompanionEntry).mockClear()
    const wrapper = await mountEntry(entry({}))
    expect(wrapper.find('[data-testid="companion-entry"]').exists()).toBe(false)
    expect(getCompanionEntry).not.toHaveBeenCalled()
  })
})
