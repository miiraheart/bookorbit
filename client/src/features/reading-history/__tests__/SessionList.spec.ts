import { mount, RouterLinkStub } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import type { ReadingSessionListItem } from '@bookorbit/types'
import SessionList from '../components/SessionList.vue'

function session(overrides: Partial<ReadingSessionListItem>): ReadingSessionListItem {
  return {
    id: 1,
    bookId: 6498,
    title: 'The September House',
    authors: ['Carissa Orlando'],
    seriesName: null,
    seriesIndex: null,
    coverVersion: null,
    format: 'm4b',
    sessionType: 'listen',
    source: 'ios',
    startedAt: new Date(2026, 10, 28, 21, 49).toISOString(),
    endedAt: new Date(2026, 10, 28, 22, 17).toISOString(),
    durationSeconds: 1702,
    endProgress: 51.06,
    ...overrides,
  }
}

function mountList(sessions: ReadingSessionListItem[], hasMore = false) {
  return mount(SessionList, {
    props: { sessions, hasMore, loading: false },
    global: { stubs: { RouterLink: RouterLinkStub, HistoryCover: true } },
  })
}

describe('SessionList', () => {
  it('puts each day under a dated heading with its year, newest first', () => {
    const wrapper = mountList([
      session({ id: 3 }),
      session({ id: 2, startedAt: new Date(2026, 10, 28, 8, 0).toISOString(), durationSeconds: 600 }),
      session({ id: 1, startedAt: new Date(2023, 3, 5, 20, 0).toISOString(), source: 'audiobookshelf' }),
    ])

    const labels = wrapper.findAll('[data-test="session-day-label"]').map((label) => label.text())
    expect(labels).toHaveLength(2)
    expect(labels[0]).toContain('2026')
    expect(labels[1]).toContain('2023')
    expect(wrapper.findAll('[data-test="session-day"]')[0]!.findAll('[data-test="session-row"]')).toHaveLength(2)
  })

  it('shows the book link, author, kind, duration, progress reached and source of a session', () => {
    const wrapper = mountList([session({})])
    const row = wrapper.get('[data-test="session-row"]')

    const link = row.getComponent(RouterLinkStub)
    expect(link.props('to')).toEqual({ name: 'book-detail', params: { bookId: 6498 } })
    expect(link.text()).toBe('The September House')
    expect(row.text()).toContain('Carissa Orlando')
    expect(row.get('[data-test="session-kind"]').text()).toBe('Listen')
    expect(row.get('[data-test="session-duration"]').text()).toBe('28m')
    expect(row.get('[data-test="session-progress"]').text()).toBe('51%')
    expect(row.get('[data-test="session-source"]').text()).toBe('iOS app')
  })

  it('leaves out progress the session did not record and labels reading', () => {
    const row = mountList([session({ sessionType: 'read', endProgress: null, source: 'bookorbit' })]).get('[data-test="session-row"]')

    expect(row.find('[data-test="session-progress"]').exists()).toBe(false)
    expect(row.get('[data-test="session-kind"]').text()).toBe('Read')
    expect(row.get('[data-test="session-source"]').text()).toBe('BookOrbit')
  })

  it('asks for more only when there is more', async () => {
    const more = mountList([session({})], true)
    await more.get('[data-test="sessions-load-more"]').trigger('click')
    expect(more.emitted('loadMore')).toHaveLength(1)

    expect(mountList([session({})]).find('[data-test="sessions-load-more"]').exists()).toBe(false)
  })
})
