import { mount, RouterLinkStub } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'
import type { BookReadingSession, ReadingAttempt } from '@bookorbit/types'
import { i18n } from '@/i18n'
import ReadingLogLedger from '../ReadingLogLedger.vue'

function makeSession(overrides: Partial<BookReadingSession> = {}): BookReadingSession {
  return {
    id: 1,
    bookFileId: 17,
    startedAt: '2026-04-15T10:00:00.000Z',
    endedAt: '2026-04-15T10:30:00.000Z',
    durationSeconds: 1800,
    progressDelta: 5.5,
    endProgress: 42,
    format: 'epub',
    source: 'web',
    attemptId: 1,
    ...overrides,
  }
}

function makeAttempt(overrides: Partial<ReadingAttempt> = {}): ReadingAttempt {
  return {
    id: 1,
    bookId: 10,
    startedOn: '2026-04-01',
    endedOn: null,
    outcome: null,
    origin: 'bookorbit',
    externalProvider: null,
    externalId: null,
    rating: null,
    totalSessions: 1,
    totalSeconds: 1800,
    createdAt: '2026-04-01T00:00:00.000Z',
    updatedAt: '2026-04-01T00:00:00.000Z',
    ...overrides,
  }
}

function mountLedger(props: Record<string, unknown> = {}) {
  return mount(ReadingLogLedger, {
    props: {
      bookId: 10,
      sessions: [makeSession()],
      total: 1,
      sortBy: 'startedAt',
      sortDir: 'desc' as const,
      loading: false,
      loadingMore: false,
      hasMore: false,
      attempts: [makeAttempt()],
      ...props,
    },
    global: { stubs: { RouterLink: RouterLinkStub } },
  })
}

describe('ReadingLogLedger', () => {
  it('shows the empty state when there are no sessions', () => {
    const wrapper = mountLedger({ sessions: [], total: 0 })
    expect(wrapper.text()).toContain('No sessions recorded yet')
  })

  it('renders one row per session with its duration and change', () => {
    const wrapper = mountLedger({
      sessions: [makeSession({ id: 1, durationSeconds: 3660 }), makeSession({ id: 2, startedAt: '2026-04-15T08:00:00.000Z', progressDelta: -12 })],
      total: 2,
    })
    const text = wrapper.text()
    expect(text).toContain('1h 1m')
    expect(text).toContain('+5.5%')
    expect(text).toContain('-12.0%')
  })

  it('marks a stall of three days or more between two sessions', () => {
    const wrapper = mountLedger({
      sessions: [makeSession({ id: 1, startedAt: '2026-04-15T10:00:00.000Z' }), makeSession({ id: 2, startedAt: '2026-04-09T10:00:00.000Z' })],
      total: 2,
    })
    expect(wrapper.text()).toContain('5 days without reading')
  })

  it('leaves a single day off unmarked', () => {
    const wrapper = mountLedger({
      sessions: [makeSession({ id: 1, startedAt: '2026-04-15T10:00:00.000Z' }), makeSession({ id: 2, startedAt: '2026-04-13T10:00:00.000Z' })],
      total: 2,
    })
    expect(wrapper.text()).not.toContain('without reading')
  })

  it('rules off where the newer of two attempts began', () => {
    const wrapper = mountLedger({
      sessions: [
        makeSession({ id: 1, startedAt: '2026-04-15T10:00:00.000Z', attemptId: 2 }),
        makeSession({ id: 2, startedAt: '2026-04-14T10:00:00.000Z', attemptId: 1 }),
      ],
      total: 2,
      hasMore: true,
      attempts: [makeAttempt({ id: 1 }), makeAttempt({ id: 2, startedOn: '2026-04-15' })],
    })
    expect(wrapper.text()).toContain('Attempt 2 began')
    // hasMore is true, so the start of the oldest attempt is not claimed.
    expect(wrapper.text()).not.toContain('Attempt 1 began')
  })

  it('claims where the oldest attempt began once nothing older is left to load', () => {
    const wrapper = mountLedger({
      sessions: [makeSession({ id: 1, attemptId: 1 })],
      total: 1,
      hasMore: false,
      attempts: [makeAttempt({ id: 1 })],
    })
    expect(wrapper.text()).toContain('Attempt 1 began')
  })

  it('does not rule off sessions that were recorded while no attempt was open', () => {
    const wrapper = mountLedger({
      sessions: [
        makeSession({ id: 1, startedAt: '2026-04-15T10:00:00.000Z', attemptId: null }),
        makeSession({ id: 2, startedAt: '2026-04-14T10:00:00.000Z', attemptId: 1 }),
      ],
      total: 2,
      attempts: [makeAttempt({ id: 1 })],
    })
    expect(wrapper.text()).not.toContain('Outside any attempt')
    // Only the tail rule for the attempt that does exist; the null side is not an event.
    expect(wrapper.findAll('p').filter((row) => row.text().includes('began'))).toHaveLength(1)
  })

  it('drops the gap and attempt rows when the ledger is not in date order', () => {
    const wrapper = mountLedger({
      sortBy: 'durationSeconds',
      sessions: [
        makeSession({ id: 1, startedAt: '2026-04-15T10:00:00.000Z', attemptId: 2 }),
        makeSession({ id: 2, startedAt: '2026-04-01T10:00:00.000Z', attemptId: 1 }),
      ],
      total: 2,
      attempts: [makeAttempt({ id: 1 }), makeAttempt({ id: 2 })],
    })
    const text = wrapper.text()
    expect(text).not.toContain('without reading')
    expect(text).not.toContain('began')
  })

  it('emits a sort change when a sortable column is clicked', async () => {
    const wrapper = mountLedger()
    const lengthHeader = wrapper.find('button[data-sort-column="durationSeconds"]')
    await lengthHeader.trigger('click')
    expect(wrapper.emitted('sortChange')?.[0]).toEqual(['durationSeconds', 'asc'])
  })

  it('asks to delete a session and leaves the confirmation to the tab', async () => {
    const wrapper = mountLedger()
    await wrapper.find('button[data-session-id="1"]').trigger('click')
    expect(wrapper.emitted('deleteSession')).toEqual([[1]])
  })

  it('offers to continue from every session it can open, and says why the others have no button', async () => {
    const wrapper = mountLedger({
      sessions: [
        makeSession({ id: 1290, format: 'm4b', endProgress: 30, source: 'ios' }),
        makeSession({ id: 1289, endProgress: 63.46 }),
        makeSession({ id: 3, endProgress: null }),
        makeSession({ id: 4, format: 'pdf' }),
        makeSession({ id: 5, format: 'cbz' }),
        makeSession({ id: 6, format: 'kepub' }),
        makeSession({ id: 7, format: null }),
      ],
      total: 7,
    })
    const buttons = wrapper.findAll('button[data-continue-session-id]')

    expect(buttons.map((button) => button.attributes('data-continue-session-id'))).toEqual(['1290', '1289', '4', '5'])
    expect(wrapper.findAll('[data-continue-obstacle]').map((reason) => [reason.attributes('data-continue-obstacle'), reason.text()])).toEqual([
      ['3', 'No end position was recorded'],
      ['6', 'This format does not open in the reader'],
      ['7', 'No book format was recorded'],
    ])
    expect(buttons[1]!.text()).toBe('Continue from here')
    expect(buttons[1]!.attributes('aria-label')).toContain('63.5%')

    await buttons[1]!.trigger('click')
    expect(wrapper.emitted('continueSession')).toEqual([[1289]])
  })

  it('holds every continue button while the book is being moved', () => {
    const wrapper = mountLedger({ sessions: [makeSession({ id: 1 }), makeSession({ id: 2 })], total: 2, continuingId: 1 })
    expect(wrapper.findAll('button[data-continue-session-id]').every((button) => button.attributes('disabled') !== undefined)).toBe(true)
  })

  it('offers load more only while more rows exist', async () => {
    const wrapper = mountLedger({ hasMore: true, total: 40 })
    const loadMore = wrapper.findAll('button').find((button) => button.text() === 'Load more')
    expect(loadMore).toBeDefined()
    await loadMore!.trigger('click')
    expect(wrapper.emitted('loadMore')).toBeTruthy()

    const settled = mountLedger({ hasMore: false })
    expect(settled.findAll('button').some((button) => button.text() === 'Load more')).toBe(false)
  })

  describe('session source', () => {
    beforeEach(() => {
      i18n.global.locale.value = 'en'
    })

    function sourceLabels(wrapper: ReturnType<typeof mountLedger>) {
      return wrapper.findAll('[role="img"]').map((dot) => ({ title: dot.attributes('title'), label: dot.attributes('aria-label') }))
    }

    it('names the KOReader device after the source', () => {
      const wrapper = mountLedger({
        sessions: [
          makeSession({ id: 1, source: 'koreader', device: { deviceId: 'kobo-1', model: 'Kobo_io', name: null } }),
          makeSession({
            id: 2,
            source: 'koreader',
            startedAt: '2026-04-14T10:00:00.000Z',
            device: { deviceId: 'phone-1', model: 'husky', name: 'Pixel' },
          }),
        ],
        total: 2,
      })

      expect(sourceLabels(wrapper)).toEqual([
        { title: 'KOReader · Kobo Libra 2', label: 'KOReader · Kobo Libra 2' },
        { title: 'KOReader · Pixel', label: 'KOReader · Pixel' },
      ])
    })

    it('names only the source when the session has no known device', () => {
      const wrapper = mountLedger({
        sessions: [
          makeSession({ id: 1, source: 'web', startedAt: '2026-04-15T10:00:00.000Z' }),
          makeSession({ id: 2, source: 'koreader', startedAt: '2026-04-14T10:00:00.000Z', device: { deviceId: 'bare-1', model: null, name: null } }),
          makeSession({ id: 3, source: 'koreader', startedAt: '2026-04-13T10:00:00.000Z', device: null }),
          makeSession({ id: 4, source: 'koreader', startedAt: '2026-04-12T10:00:00.000Z' }),
        ],
        total: 4,
      })

      expect(sourceLabels(wrapper).map((dot) => dot.label)).toEqual(['BookOrbit', 'KOReader', 'KOReader', 'KOReader'])
    })

    it('writes the device beside the source once the ledger has room, and widens that column only then', () => {
      const withDevice = mountLedger({
        sessions: [makeSession({ id: 1, source: 'koreader', device: { deviceId: 'kobo-1', model: 'Kobo_io', name: null } })],
      })
      const label = withDevice.get('[data-session-device]')
      expect(label.text()).toBe('Kobo Libra 2')
      expect(label.attributes('aria-hidden')).toBe('true')
      expect(label.classes()).toEqual(expect.arrayContaining(['hidden', '@[42rem]/ledger:block']))
      expect(withDevice.html()).toContain('3.25rem_10rem_1.5rem')

      const withoutDevice = mountLedger({
        sessions: [makeSession({ id: 1, source: 'koreader', device: { deviceId: 'bare-1', model: null, name: null } })],
      })
      expect(withoutDevice.find('[data-session-device]').exists()).toBe(false)
      expect(withoutDevice.html()).not.toContain('10rem')
    })

    it('steps its columns by its own width rather than the window width', () => {
      const wrapper = mountLedger()
      expect(wrapper.get('section').classes()).toContain('@container/ledger')
      expect(wrapper.html()).not.toMatch(/\b(sm|lg):(grid-cols|flex|block)/)
    })
  })
})
