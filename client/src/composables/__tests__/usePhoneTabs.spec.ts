import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { Permission, type AuthUser, type BookRequestSummary } from '@bookorbit/types'

const mocks = vi.hoisted(() => ({
  permissions: new Set<string>(),
  api: vi.fn<(path: string, init?: RequestInit) => Promise<Response>>(),
  toastError: vi.fn<(message: string) => void>(),
}))
const user = ref<AuthUser | null>(null)
const requestSummary = ref<BookRequestSummary | null>(null)

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: { count?: number }) => (params?.count === undefined ? key : `${key}:${params.count}`),
    te: () => false,
  }),
}))
vi.mock('vue-sonner', () => ({ toast: { error: mocks.toastError } }))
vi.mock('@/lib/api', () => ({ api: mocks.api }))
vi.mock('vue-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  useRoute: () => ({ name: 'dashboard', params: {}, query: {} }),
}))
vi.mock('@/features/auth/composables/useAuth', () => ({ useAuth: () => ({ user }) }))
vi.mock('@/features/auth/composables/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: (name: string) => mocks.permissions.has(name) }),
}))
vi.mock('@/features/book-requests/composables/useBookRequestSummary', () => ({ useBookRequestSummary: () => ({ summary: requestSummary }) }))
vi.mock('@/features/jobs/composables/useJobsSummary', () => ({ useJobsSummary: () => ({ summary: ref(null) }) }))
vi.mock('@/features/next-up/composables/useNextUp', () => ({
  useNextUp: () => ({ state: ref({ collectionId: null, bookIds: [], memberBookIds: [] }), ensureLoaded: vi.fn<() => Promise<void>>() }),
}))

const { usePhoneTabs } = await import('../usePhoneTabs')
const { cancelPendingPhoneNavSave } = await import('../usePhoneNavPrefs')

function signIn(settings: Record<string, unknown> = {}) {
  user.value = { id: 7, username: 'reader', settings } as unknown as AuthUser
}

function deferred() {
  let resolve!: (value: Response) => void
  const promise = new Promise<Response>((done) => (resolve = done))
  return { promise, resolve }
}

function sentBodies() {
  return mocks.api.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))
}

const ids = (tabs: { id: string }[]) => tabs.map((tab) => tab.id)

describe('usePhoneTabs', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mocks.permissions.clear()
    mocks.api.mockReset()
    mocks.toastError.mockReset()
    requestSummary.value = null
    signIn()
  })
  afterEach(() => {
    cancelPendingPhoneNavSave()
    vi.useRealTimers()
  })

  it('starts on the real default tabs and saves her choice as phoneNav', async () => {
    mocks.api.mockResolvedValue(new Response('{}', { status: 200 }))
    const { tabs, setEnabled } = usePhoneTabs()
    expect(ids(tabs.value)).toEqual(['dashboard', 'libraries', 'search', 'next-up'])
    setEnabled(false)
    await vi.runAllTimersAsync()
    expect(mocks.api).toHaveBeenCalledWith('/api/v1/users/me/settings', expect.objectContaining({ method: 'PATCH' }))
    expect(sentBodies()).toEqual([{ settings: { phoneNav: { enabled: false, tabs: [] } } }])
  })

  it('builds quick changes on each other, so two moves up move the tab two places', async () => {
    const first = deferred()
    mocks.api.mockReturnValueOnce(first.promise).mockResolvedValue(new Response('{}', { status: 200 }))
    const { tabs, setTabs } = usePhoneTabs()
    const moveUp = (id: string) => {
      const next = ids(tabs.value)
      const index = next.indexOf(id)
      ;[next[index - 1], next[index]] = [next[index]!, next[index - 1]!]
      setTabs(next)
    }
    moveUp('next-up')
    await vi.advanceTimersByTimeAsync(1000)
    moveUp('next-up')
    expect(ids(tabs.value)).toEqual(['dashboard', 'next-up', 'libraries', 'search'])
    first.resolve(new Response('{}', { status: 200 }))
    await vi.runAllTimersAsync()
    expect(sentBodies().at(-1)).toEqual({ settings: { phoneNav: { enabled: true, tabs: ['dashboard', 'next-up', 'libraries', 'search'] } } })
  })

  it('goes back to what was saved and says so when a save fails', async () => {
    mocks.api.mockResolvedValue(new Response('{}', { status: 500 }))
    const { tabs, setTabs } = usePhoneTabs()
    setTabs(['discover', 'dashboard', 'libraries', 'search'])
    expect(ids(tabs.value)[0]).toBe('discover')
    await vi.runAllTimersAsync()
    expect(ids(tabs.value)).toEqual(['dashboard', 'libraries', 'search', 'next-up'])
    expect(mocks.toastError).toHaveBeenCalledWith(expect.stringContaining('could not be saved'))
  })

  it('keeps one save on its way at a time and sends the latest choice after it', async () => {
    const first = deferred()
    mocks.api.mockReturnValueOnce(first.promise).mockResolvedValue(new Response('{}', { status: 200 }))
    const { setEnabled, setTabs } = usePhoneTabs()
    setEnabled(false)
    await vi.advanceTimersByTimeAsync(1000)
    setTabs(['discover', 'dashboard', 'libraries', 'search'])
    await vi.advanceTimersByTimeAsync(1000)
    expect(mocks.api).toHaveBeenCalledTimes(1)
    first.resolve(new Response('{}', { status: 200 }))
    await vi.runAllTimersAsync()
    expect(mocks.api).toHaveBeenCalledTimes(2)
    expect(sentBodies()[1]).toEqual({ settings: { phoneNav: { enabled: false, tabs: ['discover', 'dashboard', 'libraries', 'search'] } } })
  })

  it('goes back to a choice another device saved since, not to an older one', async () => {
    mocks.api.mockResolvedValueOnce(new Response('{}', { status: 200 })).mockResolvedValue(new Response('{}', { status: 500 }))
    const { tabs, setEnabled, setTabs } = usePhoneTabs()
    setEnabled(false)
    await vi.runAllTimersAsync()
    signIn({ phoneNav: { enabled: true, tabs: ['statistics', 'dashboard', 'libraries', 'search'] } })
    setTabs(['discover', 'dashboard', 'libraries', 'search'])
    await vi.runAllTimersAsync()
    expect(ids(tabs.value)).toEqual(['statistics', 'dashboard', 'libraries', 'search'])
  })

  it('sends nothing for her once she signed out, and a save already on its way stays silent', async () => {
    const first = deferred()
    mocks.api.mockReturnValueOnce(first.promise)
    const { setEnabled, setTabs } = usePhoneTabs()
    setEnabled(false)
    await vi.advanceTimersByTimeAsync(1000)
    setTabs(['discover', 'dashboard', 'libraries', 'search'])
    cancelPendingPhoneNavSave()
    signIn()
    first.resolve(new Response('{}', { status: 500 }))
    await vi.runAllTimersAsync()
    expect(mocks.api).toHaveBeenCalledTimes(1)
    expect(mocks.toastError).not.toHaveBeenCalled()
  })

  it('counts open requests on the requests tab, as the sidebar does', () => {
    mocks.permissions.add(Permission.BookRequestAccess)
    requestSummary.value = { active: 0, mine: 3 } as unknown as BookRequestSummary
    signIn({ phoneNav: { tabs: ['book-requests'] } })
    const { tabs } = usePhoneTabs()
    const requests = tabs.value.find((tab) => tab.id === 'book-requests')
    expect(requests?.badge).toEqual(expect.objectContaining({ value: 3, tone: 'accent' }))
  })
})
