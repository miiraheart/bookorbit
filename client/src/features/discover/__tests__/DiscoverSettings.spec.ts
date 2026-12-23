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
  saveLevels: vi.fn<(levels: unknown) => Promise<unknown>>(),
  importLevels: vi.fn<(file: unknown) => Promise<unknown>>(),
  fetchWordList: vi.fn<() => Promise<unknown>>(),
  importWordList: vi.fn<() => Promise<unknown>>(),
  measureLevels: vi.fn<() => Promise<unknown>>(),
  toast: { success: vi.fn<(...args: unknown[]) => void>(), error: vi.fn<(...args: unknown[]) => void>() },
}))

vi.mock('../api/discover.api', () => ({
  fetchDiscoverPreferences: mocks.fetchPreferences,
  unhideDiscoverEntry: mocks.unhideEntry,
  fetchDiscoverSources: mocks.fetchSources,
  saveDiscoverSources: mocks.saveSources,
  saveDiscoverLevels: mocks.saveLevels,
  importDiscoverLevels: mocks.importLevels,
  fetchBookLevelsWordList: mocks.fetchWordList,
  importBookLevelsWordList: mocks.importWordList,
  measureBookLevels: mocks.measureLevels,
}))
vi.mock('@/features/auth/composables/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: (name: string) => mocks.permissions.has(name) }),
}))
vi.mock('vue-sonner', () => ({ toast: mocks.toast }))

import DiscoverSettings from '../views/DiscoverSettings.vue'

const AT = '2026-12-11T17:00:00.000Z'
const PATH = '/data/lexicons/Lexique383.tsv'
const LEXICON = { name: 'Lexique 3.83', formCount: 142694, lemmaCount: 46947, importedAt: AT }
const importRun = (change: Record<string, unknown> = {}) => ({
  id: 3,
  status: 'completed',
  errorCode: null,
  formsImported: 142694,
  lemmasImported: 46947,
  finishedAt: AT,
  ...change,
})
const measureRun = (change: Record<string, unknown> = {}) => ({
  id: 4,
  status: 'completed',
  errorCode: null,
  totalBooks: 40,
  measuredBooks: 37,
  failedBooks: 1,
  finishedAt: AT,
  ...change,
})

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
      levels: { min: 'B1', max: 'B2', maxUnknownPerPage: null },
    })
    mocks.fetchSources.mockResolvedValue(sources())
    mocks.fetchWordList.mockResolvedValue({ lexicon: null, path: PATH, staleBooks: null, lastImport: null, lastMeasure: null })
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

  it('saves her level range and unknown words a page, and lets an admin import the levels file', async () => {
    mocks.permissions.add('manage_metadata_config')
    mocks.saveLevels.mockResolvedValue({})
    mocks.importLevels.mockResolvedValue({
      received: 4,
      skipped: 1,
      matchedByPath: 1,
      matchedByTitle: 1,
      unmatched: 1,
      unmatchedTitles: ['Le Polar (Jean Dupont)'],
    })
    const { wrapper } = await renderAt(DiscoverSettings, '/discover')
    await flushPromises()
    expect(wrapper.findAll('[data-testid="discover-levels-min"] option').map((option) => option.text())).toEqual([
      'B1',
      'B1+',
      'B2',
      'B2+',
      'C1',
      'C1+',
      'C2',
    ])
    await wrapper.find('[data-testid="discover-levels-min"]').setValue('B1+')
    await wrapper.find('[data-testid="discover-levels-unknown"]').setValue('10')
    await wrapper.find('[data-testid="discover-levels-save"]').trigger('click')
    await flushPromises()
    expect(mocks.saveLevels).toHaveBeenCalledWith({ min: 'B1+', max: 'B2', maxUnknownPerPage: 10 })
    const input = wrapper.find('[data-testid="discover-levels-file"]')
    const file = new File([JSON.stringify({ '/a.epub': { title: 'A', cefr: 'B1' } })], 'book-levels.json', { type: 'application/json' })
    Object.defineProperty(input.element, 'files', { value: [file] })
    await input.trigger('change')
    await flushPromises()
    await flushPromises()
    expect(mocks.importLevels).toHaveBeenCalledWith({ '/a.epub': { title: 'A', cefr: 'B1' } })
    expect(wrapper.find('[data-testid="discover-levels-result"]').text()).toContain(
      '2 of 4 books matched (1 by path, 1 by title); 1 not found, 1 without a level: Le Polar (Jean Dupont)',
    )
  })

  it('hides the levels import from a reader who is not an admin', async () => {
    const { wrapper } = await renderAt(DiscoverSettings, '/discover')
    await flushPromises()
    expect(wrapper.find('[data-testid="discover-levels-settings"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="discover-levels-import"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="discover-word-list"]').exists()).toBe(false)
    expect(mocks.fetchWordList).not.toHaveBeenCalled()
  })

  it('lets an admin import the word list as a job, follows the run, and credits the word list', async () => {
    mocks.permissions.add('manage_metadata_config')
    mocks.importWordList.mockResolvedValue({
      lexicon: null,
      path: PATH,
      staleBooks: null,
      lastImport: importRun({ status: 'running', formsImported: null, lemmasImported: null, finishedAt: null }),
      lastMeasure: null,
    })
    const { wrapper } = await renderAt(DiscoverSettings, '/discover')
    await flushPromises()
    expect(wrapper.find('[data-testid="discover-word-list-current"]').text()).toBe('No word list imported yet.')
    expect(wrapper.find('[data-testid="discover-word-list"]').text()).toContain(`put Lexique383.tsv at ${PATH}`)
    expect(wrapper.find('[data-testid="discover-word-list-measure"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-testid="discover-word-list-no-list"]').text()).toBe('Import the word list first.')
    expect(wrapper.find('[data-testid="discover-word-list-attribution"]').text()).toBe(
      'Word frequencies: Lexique 3.83, New and Pallier, lexique.org, CC BY-SA 4.0.',
    )

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      await wrapper.find('[data-testid="discover-word-list-import"]').trigger('click')
      await flushPromises()
      expect(mocks.toast.success).toHaveBeenCalledWith('Import asked: follow it on the Jobs page.')
      expect(wrapper.find('[data-testid="discover-word-list-run"]').text()).toContain('Importing the word list…')
      expect(wrapper.find('[data-testid="discover-word-list-import"]').attributes('disabled')).toBeDefined()

      mocks.fetchWordList.mockResolvedValue({ lexicon: LEXICON, path: PATH, staleBooks: 40, lastImport: importRun(), lastMeasure: null })
      await vi.advanceTimersByTimeAsync(2000)
      await flushPromises()
    } finally {
      vi.useRealTimers()
    }
    expect(wrapper.find('[data-testid="discover-word-list-current"]').text()).toMatch(/^Lexique 3\.83: 142,694 forms, 46,947 words, imported /)
    expect(wrapper.find('[data-testid="discover-word-list-run"]').text()).toContain('142,694 forms and 46,947 words imported.')
    expect(wrapper.find('[data-testid="discover-word-list-stale"]').text()).toBe('40 books to read at the next measure.')
    expect(wrapper.find('[data-testid="discover-word-list-import"]').attributes('disabled')).toBeUndefined()
    expect(wrapper.find('[data-testid="discover-word-list-measure"]').attributes('disabled')).toBeUndefined()
  })

  it('lets an admin measure with the imported list, and only the measure button waits on it', async () => {
    mocks.permissions.add('manage_metadata_config')
    mocks.fetchWordList.mockResolvedValue({ lexicon: LEXICON, path: PATH, staleBooks: 40, lastImport: importRun(), lastMeasure: null })
    mocks.measureLevels.mockResolvedValue({
      lexicon: LEXICON,
      path: PATH,
      staleBooks: null,
      lastImport: importRun(),
      lastMeasure: measureRun({ status: 'running', finishedAt: null }),
    })
    const { wrapper } = await renderAt(DiscoverSettings, '/discover')
    await flushPromises()

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      await wrapper.find('[data-testid="discover-word-list-measure"]').trigger('click')
      await flushPromises()
      expect(mocks.toast.success).toHaveBeenCalledWith('Measuring asked: follow it on the Jobs page.')
      expect(wrapper.find('[data-testid="discover-word-list-measure-run"]').text()).toContain('Measuring…')
      expect(wrapper.find('[data-testid="discover-word-list-measure"]').attributes('disabled')).toBeDefined()
      expect(wrapper.find('[data-testid="discover-word-list-import"]').attributes('disabled')).toBeUndefined()

      mocks.fetchWordList.mockResolvedValue({ lexicon: LEXICON, path: PATH, staleBooks: 0, lastImport: importRun(), lastMeasure: measureRun() })
      await vi.advanceTimersByTimeAsync(2000)
      await flushPromises()
    } finally {
      vi.useRealTimers()
    }
    expect(wrapper.find('[data-testid="discover-word-list-measure-run"]').text()).toContain('37 of 40 books measured, 1 could not be read')
    expect(wrapper.find('[data-testid="discover-word-list-stale"]').text()).toBe('Every book is measured with this list.')
  })

  it('tells an admin where the file is missing, when the file changed nothing, and when a measure waits for a list', async () => {
    mocks.permissions.add('manage_metadata_config')
    mocks.fetchWordList.mockResolvedValue({
      lexicon: null,
      path: PATH,
      staleBooks: null,
      lastImport: importRun({ status: 'failed', errorCode: 'lexicon-missing', formsImported: null, lemmasImported: null }),
      lastMeasure: measureRun({ status: 'needs-you', errorCode: 'lexicon-not-imported', totalBooks: 0, finishedAt: null }),
    })
    const missing = await renderAt(DiscoverSettings, '/discover')
    await flushPromises()
    expect(missing.wrapper.find('[data-testid="discover-word-list-run"]').text()).toContain(`No file at ${PATH}.`)
    expect(missing.wrapper.find('[data-testid="discover-word-list-measure-run"]').text()).toContain('Import the word list first.')
    expect(missing.wrapper.find('[data-testid="discover-word-list-no-list"]').exists()).toBe(false)

    mocks.fetchWordList.mockResolvedValue({
      lexicon: LEXICON,
      path: PATH,
      staleBooks: 0,
      lastImport: importRun({ formsImported: 0, lemmasImported: 0 }),
      lastMeasure: measureRun({ totalBooks: 0, measuredBooks: 0, failedBooks: 0 }),
    })
    const unchanged = await renderAt(DiscoverSettings, '/discover')
    await flushPromises()
    expect(unchanged.wrapper.find('[data-testid="discover-word-list-run"]').text()).toContain(
      'The file holds the list already imported: nothing changed.',
    )
    expect(unchanged.wrapper.find('[data-testid="discover-word-list-measure-run"]').text()).toContain('Every book is already measured.')
  })
})
