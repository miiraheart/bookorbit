import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { DISCOVER_SOURCE_KEYS, type DiscoverSourceStatus } from '@bookorbit/types'
import { renderAt } from './discoverHarness'

const mocks = vi.hoisted(() => ({
  permissions: new Set<string>(),
  fetchPreferences: vi.fn<() => Promise<unknown>>(),
  unhideEntry: vi.fn<(kind: string, key: string) => Promise<unknown>>(),
  fetchSources: vi.fn<() => Promise<unknown>>(),
  saveSources: vi.fn<(settings: { order: string[]; disabled: string[] }) => Promise<unknown>>(),
  toast: { success: vi.fn<(...args: unknown[]) => void>(), error: vi.fn<(...args: unknown[]) => void>() },
}))

vi.mock('../api/discover.api', () => ({
  fetchDiscoverPreferences: mocks.fetchPreferences,
  unhideDiscoverEntry: mocks.unhideEntry,
  fetchDiscoverSources: mocks.fetchSources,
  saveDiscoverSources: mocks.saveSources,
}))
vi.mock('@/features/auth/composables/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: (name: string) => mocks.permissions.has(name) }),
}))
vi.mock('vue-sonner', () => ({ toast: mocks.toast }))

import DiscoverSettings from '../views/DiscoverSettings.vue'

const AT = '2026-12-11T17:00:00.000Z'

function sources(disabled: string[] = []): DiscoverSourceStatus[] {
  return DISCOVER_SOURCE_KEYS.map((key, index) => ({
    key,
    enabled: !disabled.includes(key),
    priority: index + 1,
    lastSuccessAt: key === 'apple-fr' ? AT : null,
    lastError: key === 'paris' ? 'HTTP 503' : null,
    items: key === 'apple-fr' ? 150 : 0,
    feeds: key === 'apple-fr' ? 10 : 0,
    requestsPerNight: key === 'apple-fr' ? 10 : 1,
    available: key !== 'hardcover',
    slow: key === 'noosfere' || key === 'livraddict',
    stoppedUntil: key === 'livraddict' ? AT : null,
    stopReason: key === 'livraddict' ? 'bot challenge on www.livraddict.com/biblio/toplivres.php?g=Fantasy' : null,
    needsKey: key === 'google-books',
    fill: null,
  }))
}

describe('Discover settings', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.permissions.clear()
    mocks.fetchPreferences.mockResolvedValue({
      order: [],
      hidden: [],
      hiddenBooks: [{ key: '1001', label: 'Fourth Wing', hiddenAt: AT }],
      hiddenAuthors: [{ key: 'colleen hoover', label: 'Colleen Hoover', hiddenAt: AT }],
      hiddenLists: [],
    })
    mocks.fetchSources.mockResolvedValue(sources())
    mocks.saveSources.mockImplementation((settings) => Promise.resolve(sources(settings.disabled)))
    mocks.unhideEntry.mockImplementation((kind) =>
      Promise.resolve({
        order: [],
        hidden: [],
        hiddenBooks: [],
        hiddenAuthors: [],
        hiddenLists: [],
        [kind === 'authors' ? 'hiddenAuthors' : 'hiddenBooks']: [],
      }),
    )
  })

  it('lists her hidden authors and books with their dates, and shows one again', async () => {
    const { wrapper } = await renderAt(DiscoverSettings, '/discover')
    await flushPromises()
    expect(wrapper.find('[data-testid="discover-sources"]').exists()).toBe(false)
    const entries = wrapper.findAll('[data-testid="discover-hidden-entry"]')
    expect(entries.map((entry) => entry.find('p').text())).toEqual(['Colleen Hoover', 'Fourth Wing'])
    await entries[0].find('[data-testid="discover-unhide"]').trigger('click')
    await flushPromises()
    expect(mocks.unhideEntry).toHaveBeenCalledWith('authors', 'colleen hoover')
  })

  it('lets an admin turn sources off and reorder them, with how each fared and the private use note', async () => {
    mocks.permissions.add('manage_metadata_config')
    const { wrapper } = await renderAt(DiscoverSettings, '/discover')
    await flushPromises()
    const apple = wrapper.find('[data-testid="discover-source-apple-fr"]')
    expect(apple.text()).toContain('150 books in 10 lists')
    expect(apple.text()).toContain('up to 10 requests a night')
    expect(apple.find('[data-testid="discover-source-private"]').text()).toContain('never shared')
    expect(wrapper.find('[data-testid="discover-source-paris"] [data-testid="discover-source-error"]').text()).toBe('Last error: HTTP 503')
    expect(wrapper.find('[data-testid="discover-source-hardcover"]').text()).toContain('Not connected yet')
    expect(wrapper.find('[data-testid="discover-source-noosfere"] [data-testid="discover-source-slow"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="discover-source-livraddict"] [data-testid="discover-source-stopped"]').text()).toContain(
      'bot challenge on www.livraddict.com',
    )
    await apple.find('[role="switch"]').trigger('click')
    await flushPromises()
    expect(mocks.saveSources).toHaveBeenLastCalledWith({ order: [...DISCOVER_SOURCE_KEYS], disabled: ['apple-fr'] })
    await wrapper.find('[data-testid="discover-source-paris"]').find('[aria-label="Move up"]').trigger('click')
    await flushPromises()
    const order = mocks.saveSources.mock.calls.at(-1)![0].order
    expect(order.indexOf('paris')).toBe(DISCOVER_SOURCE_KEYS.indexOf('paris') - 1)
  })

  it('shows where the running fill stands with each source, and follows it until no source is left to read', async () => {
    vi.useFakeTimers()
    mocks.permissions.add('manage_metadata_config')
    const during = sources().map((source) => ({
      ...source,
      fill:
        source.key === 'goodreads-charts'
          ? { state: 'done' as const, error: null }
          : source.key === 'apple-fr'
            ? { state: 'failed' as const, error: 'HTTP 503' }
            : source.key === 'goodreads-genres'
              ? { state: 'reading' as const, error: null }
              : source.key === 'paris'
                ? { state: 'waiting' as const, error: null }
                : null,
    }))
    mocks.fetchSources.mockResolvedValue(during)
    const { wrapper } = await renderAt(DiscoverSettings, '/discover')
    await flushPromises()
    const state = (key: string) => wrapper.find(`[data-testid="discover-source-${key}"] [data-testid^="discover-source-fill-"]`)
    expect(state('goodreads-charts').text()).toBe('Done in this fill')
    expect(state('apple-fr').text()).toBe('Failed in this fill: HTTP 503')
    expect(state('goodreads-genres').text()).toBe('Reading now')
    expect(state('paris').text()).toBe('Waiting its turn')
    expect(state('noosfere').exists()).toBe(false)

    mocks.fetchSources.mockResolvedValue(sources())
    await vi.advanceTimersByTimeAsync(10_000)
    await flushPromises()
    expect(mocks.fetchSources).toHaveBeenCalledTimes(2)
    expect(state('goodreads-genres').exists()).toBe(false)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(mocks.fetchSources).toHaveBeenCalledTimes(2)
    vi.useRealTimers()
  })

  it('takes the Google Books key once, sends it only on save, and never shows it again', async () => {
    mocks.permissions.add('manage_metadata_config')
    mocks.saveSources.mockImplementation((settings) => Promise.resolve(sources(settings.disabled).map((source) => ({ ...source, needsKey: false }))))
    const { wrapper } = await renderAt(DiscoverSettings, '/discover')
    await flushPromises()
    const google = wrapper.find('[data-testid="discover-source-google-books"]')
    expect(google.text()).toContain('Needs a Google Books API key')
    await google.find('input.input-secret').setValue('AIza-test')
    await google.find('form').trigger('submit')
    await flushPromises()
    expect(mocks.saveSources).toHaveBeenLastCalledWith(expect.objectContaining({ googleBooksKey: 'AIza-test' }))
    expect(wrapper.find('[data-testid="discover-google-key-set"]').text()).toContain('API key saved.')
    expect(wrapper.html()).not.toContain('AIza-test')
  })
})
