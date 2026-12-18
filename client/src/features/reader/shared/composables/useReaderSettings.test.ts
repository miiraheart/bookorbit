import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ref } from 'vue'
import { CBX_READER_DEFAULTS, READER_GROUP_DEFAULTS, type PdfReaderSettings } from '@bookorbit/types'

import { sentChange } from '../lib/__tests__/fake-reader-server'

const apiMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => Promise<unknown>>())
vi.mock('@/lib/api', () => ({ api: apiMock }))

/** The JSON body of a recorded `api()` call, so an assertion can read what was actually sent. */
function sentBody(call = 0): Record<string, unknown> {
  const [path, init] = apiMock.mock.calls[call] as [string, RequestInit | undefined]
  return sentChange(path, init).body ?? {}
}

const toastMock = vi.hoisted(() => ({
  success: vi.fn<(...args: unknown[]) => unknown>(),
  error: vi.fn<(...args: unknown[]) => unknown>(),
}))
vi.mock('vue-sonner', () => ({ toast: toastMock }))

const useAuthMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => unknown>(() => ({ user: ref(null) })))
vi.mock('@/features/auth/composables/useAuth', () => ({
  useAuth: useAuthMock,
}))

import { useReaderSettings, useReaderDefaultSettings } from './useReaderSettings'
import { flushReaderSettingsSaves, resetReaderSettingsSavers } from '../lib/reader-settings-saver'

const BOOK_FILE_ID = 42
const USER_ID = 7
const BOOK_KEY = `reader:u${USER_ID}:book:${BOOK_FILE_ID}`
const defaultKey = (group: string) => `reader:u${USER_ID}:default:${group}`

function makeFakeResponse(ok: boolean, data: unknown) {
  return Promise.resolve({ ok, json: () => Promise.resolve(data) })
}

beforeEach(() => {
  localStorage.clear()
  vi.resetAllMocks()
  useAuthMock.mockReturnValue({ user: ref({ id: USER_ID }) })
  apiMock.mockResolvedValue({ ok: false, json: async () => ({}) })
})

afterEach(async () => {
  await flushReaderSettingsSaves()
  resetReaderSettingsSavers()
})

describe('useReaderSettings - load() with no localStorage', () => {
  it('initializes bookDelta to null and isCustomized to false', async () => {
    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    await s.load()

    expect(s.bookDelta.value).toBeNull()
    expect(s.isCustomized.value).toBe(false)
  })

  it('effective equals READER_GROUP_DEFAULTS for epub', async () => {
    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    await s.load()

    expect(s.effective.value).toEqual(READER_GROUP_DEFAULTS.epub)
  })

  it('effective equals READER_GROUP_DEFAULTS for cbz', async () => {
    const s = useReaderSettings(BOOK_FILE_ID, 'cbz')
    await s.load()

    expect(s.effective.value).toEqual(READER_GROUP_DEFAULTS.cbx)
  })
})

describe('useReaderSettings - load() with valid localStorage epub delta', () => {
  it('does not offer a reset for the page-choice mark alone, which the book does not show', async () => {
    localStorage.setItem(BOOK_KEY, JSON.stringify({ pageChosen: true }))
    const marked = useReaderSettings(BOOK_FILE_ID, 'epub')
    await marked.load()
    expect(marked.isCustomized.value).toBe(false)
  })

  it('sets bookDelta from localStorage and marks isCustomized', async () => {
    const delta = { fontSize: 20, isDark: true }
    localStorage.setItem(BOOK_KEY, JSON.stringify(delta))

    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    await s.load()

    expect(s.bookDelta.value).toEqual(delta)
    expect(s.isCustomized.value).toBe(true)
  })

  it('effective reflects merged settings', async () => {
    const delta = { fontSize: 24 }
    localStorage.setItem(BOOK_KEY, JSON.stringify(delta))

    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    await s.load()

    expect(s.effective.value).toMatchObject({
      ...READER_GROUP_DEFAULTS.epub,
      fontSize: 24,
    })
  })

  it('preserves the minimum EPUB font size', async () => {
    localStorage.setItem(BOOK_KEY, JSON.stringify({ fontSize: 6 }))

    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    await s.load()

    expect(s.bookDelta.value).toEqual({ fontSize: 6 })
  })

  it('preserves variable-font weights across the full CSS range', async () => {
    localStorage.setItem(BOOK_KEY, JSON.stringify({ fontWeight: 350, fontStyle: 'italic' }))

    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    await s.load()

    expect(s.bookDelta.value).toEqual({ fontWeight: 350, fontStyle: 'italic' })
  })

  it('preserves publisher paragraph spacing as an explicit per-book override', async () => {
    localStorage.setItem(defaultKey('epub'), JSON.stringify({ ...READER_GROUP_DEFAULTS.epub, paragraphSpacing: 1.2 }))
    localStorage.setItem(BOOK_KEY, JSON.stringify({ paragraphSpacing: 0 }))

    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    await s.load()

    expect(s.bookDelta.value).toEqual({ paragraphSpacing: 0 })
    expect(s.effective.value).toMatchObject({ paragraphSpacing: 0 })
  })

  it('preserves nullable typography and explicit zero in per-book settings', async () => {
    localStorage.setItem(
      defaultKey('epub'),
      JSON.stringify({
        ...READER_GROUP_DEFAULTS.epub,
        letterSpacing: 0.12,
        wordSpacing: 0.25,
        textIndent: 1.5,
      }),
    )
    localStorage.setItem(BOOK_KEY, JSON.stringify({ letterSpacing: null, wordSpacing: 0, textIndent: 0 }))

    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    await s.load()

    expect(s.bookDelta.value).toEqual({
      letterSpacing: null,
      wordSpacing: 0,
      textIndent: 0,
    })
    expect(s.effective.value).toMatchObject({
      letterSpacing: null,
      wordSpacing: 0,
      textIndent: 0,
    })
  })

  it('filters invalid EPUB spread settings from localStorage deltas', async () => {
    const raw = { fontSize: 20, fixedLayoutSpread: 'two-page' }
    localStorage.setItem(BOOK_KEY, JSON.stringify(raw))

    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    await s.load()

    expect(s.bookDelta.value).toEqual({ fontSize: 20 })
    expect(localStorage.getItem(BOOK_KEY)).toBe(JSON.stringify({ fontSize: 20 }))
  })
})

describe('useReaderSettings - load() with invalid localStorage value', () => {
  it('removes a font weight outside the CSS range', async () => {
    localStorage.setItem(BOOK_KEY, JSON.stringify({ fontWeight: 1001 }))

    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    await s.load()

    expect(s.bookDelta.value).toBeNull()
  })

  it('removes an EPUB font size below the supported minimum', async () => {
    localStorage.setItem(BOOK_KEY, JSON.stringify({ fontSize: 5 }))

    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    await s.load()

    expect(s.bookDelta.value).toBeNull()
    expect(localStorage.getItem(BOOK_KEY)).toBeNull()
  })

  it('removes paragraph spacing outside the supported range', async () => {
    localStorage.setItem(BOOK_KEY, JSON.stringify({ paragraphSpacing: 2.1 }))

    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    await s.load()

    expect(s.bookDelta.value).toBeNull()
    expect(localStorage.getItem(BOOK_KEY)).toBeNull()
  })

  it('removes typography values outside their supported ranges', async () => {
    localStorage.setItem(
      BOOK_KEY,
      JSON.stringify({
        letterSpacing: 0.21,
        wordSpacing: 0.51,
        textIndent: 4.01,
      }),
    )

    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    await s.load()

    expect(s.bookDelta.value).toBeNull()
    expect(localStorage.getItem(BOOK_KEY)).toBeNull()
  })

  it('removes localStorage key and leaves bookDelta null when value is not an object', async () => {
    localStorage.setItem(BOOK_KEY, JSON.stringify('not-an-object'))

    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    await s.load()

    expect(s.bookDelta.value).toBeNull()
    expect(s.isCustomized.value).toBe(false)
    expect(localStorage.getItem(BOOK_KEY)).toBeNull()
  })

  it('removes localStorage key and leaves bookDelta null when cbx value has no valid fields', async () => {
    localStorage.setItem(BOOK_KEY, JSON.stringify({ fitMode: 'stretch' }))

    const s = useReaderSettings(BOOK_FILE_ID, 'cbz')
    await s.load()

    expect(s.bookDelta.value).toBeNull()
    expect(s.isCustomized.value).toBe(false)
    expect(localStorage.getItem(BOOK_KEY)).toBeNull()
  })
})

describe('useReaderSettings - PDF validation', () => {
  it('keeps valid PDF settings and removes values that can break reader layout', async () => {
    localStorage.setItem(
      BOOK_KEY,
      JSON.stringify({
        scrollMode: 'horizontal',
        spread: 'odd',
        zoomMode: 'custom',
        customScale: 40,
        rotation: 45,
      }),
    )

    const settings = useReaderSettings(BOOK_FILE_ID, 'pdf')
    await settings.load()

    expect(settings.bookDelta.value).toEqual({
      scrollMode: 'horizontal',
      spread: 'odd',
      zoomMode: 'custom',
    })
    const effective = settings.effective.value as PdfReaderSettings
    expect(effective.customScale).toBe(1)
    expect(effective.rotation).toBe(0)
  })

  it('migrates wrapped mode and retains new read-only layout choices', async () => {
    localStorage.setItem(
      BOOK_KEY,
      JSON.stringify({
        scrollMode: 'wrapped',
        spread: 'auto',
        zoomMode: 'automatic',
      }),
    )

    const settings = useReaderSettings(BOOK_FILE_ID, 'pdf')
    await settings.load()

    expect(settings.bookDelta.value).toEqual({
      scrollMode: 'vertical',
      spread: 'auto',
      zoomMode: 'automatic',
    })
    expect(JSON.parse(localStorage.getItem(BOOK_KEY) ?? '{}')).toEqual({
      scrollMode: 'vertical',
      spread: 'auto',
      zoomMode: 'automatic',
    })
  })
})

describe('useReaderSettings - load() with valid cbx localStorage delta', () => {
  it('filters out invalid fitMode and keeps valid fields', async () => {
    const raw = { fitMode: 'stretch', viewMode: 'single' }
    localStorage.setItem(BOOK_KEY, JSON.stringify(raw))

    const s = useReaderSettings(BOOK_FILE_ID, 'cbz')
    await s.load()

    expect(s.bookDelta.value).not.toHaveProperty('fitMode')
    expect(s.bookDelta.value).toMatchObject({ viewMode: 'single' })
  })

  it('includes valid fitMode fit-page in bookDelta', async () => {
    const raw = { fitMode: 'fit-page', viewMode: 'two-page' }
    localStorage.setItem(BOOK_KEY, JSON.stringify(raw))

    const s = useReaderSettings(BOOK_FILE_ID, 'cbz')
    await s.load()

    expect(s.bookDelta.value).toMatchObject({
      fitMode: 'fit-page',
      viewMode: 'two-page',
    })
    expect(s.isCustomized.value).toBe(true)
  })

  it('keeps bounded integer spread gaps and removes invalid values', async () => {
    localStorage.setItem(BOOK_KEY, JSON.stringify({ spreadGap: 0, viewMode: 'two-page' }))

    const valid = useReaderSettings(BOOK_FILE_ID, 'cbz')
    await valid.load()

    expect(valid.bookDelta.value).toMatchObject({
      spreadGap: 0,
      viewMode: 'two-page',
    })

    localStorage.setItem(BOOK_KEY, JSON.stringify({ spreadGap: 65, viewMode: 'two-page' }))

    const invalid = useReaderSettings(BOOK_FILE_ID, 'cbz')
    await invalid.load()

    expect(invalid.bookDelta.value).toEqual({ viewMode: 'two-page' })
    expect(JSON.parse(localStorage.getItem(BOOK_KEY) ?? '{}')).toEqual({ viewMode: 'two-page' })
  })
})

describe('useReaderSettings - updateBookSettings', () => {
  it('merges patch into bookDelta and writes to localStorage', () => {
    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    s.updateBookSettings({ fontSize: 22 } as never)

    expect(s.bookDelta.value).toMatchObject({ fontSize: 22 })
    const stored = JSON.parse(localStorage.getItem(BOOK_KEY) ?? 'null')
    expect(stored).toMatchObject({ fontSize: 22 })
  })

  it('merges subsequent patches additively', () => {
    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    s.updateBookSettings({ fontSize: 22 } as never)
    s.updateBookSettings({ isDark: true } as never)

    expect(s.bookDelta.value).toMatchObject({ fontSize: 22, isDark: true })
  })

  it('does not call api() when sync is disabled', () => {
    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    s.updateBookSettings({ fontSize: 22 } as never)

    expect(apiMock).not.toHaveBeenCalled()
  })

  it('patches only the changed field when sync is enabled', async () => {
    useAuthMock.mockReturnValue({
      user: ref({ id: USER_ID, settings: { syncReaderPreferences: true } }),
    })
    apiMock.mockResolvedValue({ ok: true })
    // A field another client pinned on this same book, already in the local delta.
    localStorage.setItem(BOOK_KEY, JSON.stringify({ themeName: 'sepia' }))

    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    s.updateBookSettings({ fontSize: 22 } as never)

    await flushReaderSettingsSaves()
    expect(apiMock).toHaveBeenCalledWith(`/api/v1/reader/preferences/${BOOK_FILE_ID}`, expect.objectContaining({ method: 'PATCH' }))
    expect(sentBody()).toEqual({ set: { fontSize: 22 } })
  })

  it('sends nothing when the patch is empty, because the server rejects an empty body', () => {
    useAuthMock.mockReturnValue({
      user: ref({ id: USER_ID, settings: { syncReaderPreferences: true } }),
    })
    apiMock.mockResolvedValue({ ok: true })

    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    s.updateBookSettings({} as never)

    expect(apiMock).not.toHaveBeenCalled()
  })
})

describe('useReaderSettings - updateBookSettings with keys to drop', () => {
  it('drops the keys locally and sends them as unset when sync is on', async () => {
    useAuthMock.mockReturnValue({
      user: ref({ id: USER_ID, settings: { syncReaderPreferences: true } }),
    })
    apiMock.mockResolvedValue(makeFakeResponse(false, {}))
    localStorage.setItem(BOOK_KEY, JSON.stringify({ themeName: 'cream', isDark: false }))
    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    await s.load()
    apiMock.mockClear()
    apiMock.mockResolvedValue(makeFakeResponse(true, {}))

    s.updateBookSettings({ isDark: true } as never, ['themeName'])

    expect(s.bookDelta.value).toEqual({ isDark: true })
    expect(JSON.parse(localStorage.getItem(BOOK_KEY)!)).toEqual({ isDark: true })
    await flushReaderSettingsSaves()
    const patch = apiMock.mock.calls.find(
      ([url, init]) => String(url).includes(`/preferences/${BOOK_FILE_ID}`) && (init as RequestInit)?.method === 'PATCH',
    )
    expect(sentChange(patch![0] as string, patch![1] as RequestInit).body).toEqual({ set: { isDark: true }, unset: ['themeName'] })
  })
})

describe('useReaderSettings - resetBookSettings', () => {
  it('clears bookDelta, sets isCustomized false, removes from localStorage', () => {
    localStorage.setItem(BOOK_KEY, JSON.stringify({ fontSize: 20 }))

    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    s.updateBookSettings({ fontSize: 20 } as never)
    s.resetBookSettings()

    expect(s.bookDelta.value).toBeNull()
    expect(s.isCustomized.value).toBe(false)
    expect(localStorage.getItem(BOOK_KEY)).toBeNull()
  })

  it('does not call api() when sync is disabled', () => {
    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    s.resetBookSettings()

    expect(apiMock).not.toHaveBeenCalled()
  })

  it('calls api() with DELETE when sync is enabled', async () => {
    useAuthMock.mockReturnValue({
      user: ref({ id: USER_ID, settings: { syncReaderPreferences: true } }),
    })
    apiMock.mockResolvedValue({ ok: true })

    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    s.resetBookSettings()

    await flushReaderSettingsSaves()
    expect(apiMock).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`^/api/v1/reader/preferences/${BOOK_FILE_ID}\\?changedAt=\\d+$`)),
      expect.objectContaining({ method: 'DELETE' }),
    )
  })
})

describe('useReaderSettings - updateDefaultSettings', () => {
  it('merges patch into READER_GROUP_DEFAULTS when no default set', () => {
    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    s.updateDefaultSettings({ fontSize: 18 } as never)

    const stored = JSON.parse(localStorage.getItem(defaultKey('epub')) ?? 'null')
    expect(stored).toMatchObject({
      ...READER_GROUP_DEFAULTS.epub,
      fontSize: 18,
    })
  })

  it('merges patch into existing defaultSettings', () => {
    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    s.updateDefaultSettings({ fontSize: 18 } as never)
    s.updateDefaultSettings({ isDark: true } as never)

    const stored = JSON.parse(localStorage.getItem(defaultKey('epub')) ?? 'null')
    expect(stored).toMatchObject({ fontSize: 18, isDark: true })
  })

  it('patches only the changed field rather than sending a full snapshot', async () => {
    useAuthMock.mockReturnValue({
      user: ref({ id: USER_ID, settings: { syncReaderPreferences: true } }),
    })
    apiMock.mockResolvedValue({ ok: true })

    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    s.updateDefaultSettings({ fontSize: 18 } as never)

    await flushReaderSettingsSaves()
    expect(apiMock).toHaveBeenCalledWith('/api/v1/reader/defaults/epub', expect.objectContaining({ method: 'PATCH' }))
    const body = sentBody()
    expect(body).toEqual({ set: { fontSize: 18 } })
    // The whole point: nothing another client owns rides along and overwrites it.
    expect(body.settings).toBeUndefined()
  })

  it('does not call api() when sync is disabled', () => {
    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    s.updateDefaultSettings({ fontSize: 18 } as never)

    expect(apiMock).not.toHaveBeenCalled()
  })
})

describe('useReaderSettings - resetDefaultSettings', () => {
  it('removes from localStorage', () => {
    localStorage.setItem(defaultKey('epub'), JSON.stringify({ fontSize: 18 }))

    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    s.resetDefaultSettings()

    expect(localStorage.getItem(defaultKey('epub'))).toBeNull()
  })

  it('calls api() with DELETE when sync is enabled', async () => {
    useAuthMock.mockReturnValue({
      user: ref({ id: USER_ID, settings: { syncReaderPreferences: true } }),
    })
    apiMock.mockResolvedValue({ ok: true })

    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    s.resetDefaultSettings()

    await flushReaderSettingsSaves()
    expect(apiMock).toHaveBeenCalledWith(
      expect.stringMatching(/^\/api\/v1\/reader\/defaults\/epub\?changedAt=\d+$/),
      expect.objectContaining({ method: 'DELETE' }),
    )
  })

  it('does not call api() when sync is disabled', () => {
    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    s.resetDefaultSettings()

    expect(apiMock).not.toHaveBeenCalled()
  })
})

describe('useReaderSettings - syncEnabled behavior', () => {
  it('does not call api() when user is null', () => {
    useAuthMock.mockReturnValue({ user: ref(null) })

    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    s.updateBookSettings({ fontSize: 22 } as never)

    expect(apiMock).not.toHaveBeenCalled()
  })

  it('calls api() when user has syncReaderPreferences: true', async () => {
    useAuthMock.mockReturnValue({
      user: ref({ id: USER_ID, settings: { syncReaderPreferences: true } }),
    })
    apiMock.mockResolvedValue({ ok: true })

    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    s.updateBookSettings({ fontSize: 22 } as never)

    await flushReaderSettingsSaves()
    expect(apiMock).toHaveBeenCalledTimes(1)
  })

  it('does not call api() when syncReaderPreferences is false', () => {
    useAuthMock.mockReturnValue({
      user: ref({ id: USER_ID, settings: { syncReaderPreferences: false } }),
    })

    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    s.updateBookSettings({ fontSize: 22 } as never)

    expect(apiMock).not.toHaveBeenCalled()
  })
})

describe('useReaderSettings - syncFromDb (via load() when syncEnabled)', () => {
  beforeEach(() => {
    useAuthMock.mockReturnValue({
      user: ref({ id: USER_ID, settings: { syncReaderPreferences: true } }),
    })
  })

  it('keeps the page choice mark of an epub book loaded from the server', async () => {
    const delta = { themeName: 'cream', isDark: false, pageChosen: true }
    apiMock.mockResolvedValueOnce(makeFakeResponse(true, { settings: delta })).mockResolvedValueOnce(makeFakeResponse(false, {}))

    const s = useReaderSettings(BOOK_FILE_ID, 'epub')
    await s.load()

    expect(s.bookDelta.value).toEqual(delta)
  })

  it('updates bookDelta when api returns valid settings', async () => {
    apiMock.mockResolvedValueOnce(makeFakeResponse(true, { settings: { fitMode: 'fit-page' } })).mockResolvedValueOnce(makeFakeResponse(false, {}))

    const s = useReaderSettings(BOOK_FILE_ID, 'cbz')
    await s.load()

    expect(s.bookDelta.value).toMatchObject({ fitMode: 'fit-page' })
    expect(s.isCustomized.value).toBe(true)
  })

  it('updates defaultSettings when api returns group key', async () => {
    apiMock.mockResolvedValueOnce(makeFakeResponse(false, {})).mockResolvedValueOnce(
      makeFakeResponse(true, {
        cbx: { fitMode: 'fit-width', viewMode: 'single' },
      }),
    )

    const s = useReaderSettings(BOOK_FILE_ID, 'cbz')
    await s.load()

    expect(s.effective.value).toMatchObject({ fitMode: 'fit-width' })
  })

  it('does not update bookDelta when api returns non-ok response', async () => {
    apiMock.mockResolvedValueOnce(makeFakeResponse(false, { settings: { fitMode: 'fit-page' } })).mockResolvedValueOnce(makeFakeResponse(false, {}))

    const s = useReaderSettings(BOOK_FILE_ID, 'cbz')
    await s.load()

    expect(s.bookDelta.value).toBeNull()
  })
})

describe('useReaderDefaultSettings - load() with localStorage', () => {
  it('loads epub settings from localStorage', async () => {
    const stored = { ...READER_GROUP_DEFAULTS.epub, fontSize: 20 }
    localStorage.setItem(defaultKey('epub'), JSON.stringify(stored))

    const s = useReaderDefaultSettings('epub')
    await s.load()

    expect(s.effective.value).toMatchObject({ fontSize: 20 })
  })

  it('fills fixedLayoutSpread for older epub defaults in localStorage', async () => {
    const stored = { ...READER_GROUP_DEFAULTS.epub, fontSize: 20 }
    delete (stored as Record<string, unknown>).fixedLayoutSpread
    localStorage.setItem(defaultKey('epub'), JSON.stringify(stored))

    const s = useReaderDefaultSettings('epub')
    await s.load()

    expect(s.effective.value).toMatchObject({
      fontSize: 20,
      fixedLayoutSpread: 'auto',
    })
    expect(JSON.parse(localStorage.getItem(defaultKey('epub')) ?? '{}')).toMatchObject({ fixedLayoutSpread: 'auto' })
  })

  it('fills publisher paragraph spacing for older epub defaults in localStorage', async () => {
    const stored = { ...READER_GROUP_DEFAULTS.epub, fontSize: 20 }
    delete (stored as Record<string, unknown>).paragraphSpacing
    localStorage.setItem(defaultKey('epub'), JSON.stringify(stored))

    const s = useReaderDefaultSettings('epub')
    await s.load()

    expect(s.effective.value).toMatchObject({
      fontSize: 20,
      paragraphSpacing: 0,
    })
    expect(JSON.parse(localStorage.getItem(defaultKey('epub')) ?? '{}')).toMatchObject({ paragraphSpacing: 0 })
  })

  it('fills nullable publisher typography for older epub defaults in localStorage', async () => {
    const stored = { ...READER_GROUP_DEFAULTS.epub, fontSize: 20 }
    delete (stored as Record<string, unknown>).letterSpacing
    delete (stored as Record<string, unknown>).wordSpacing
    delete (stored as Record<string, unknown>).textIndent
    localStorage.setItem(defaultKey('epub'), JSON.stringify(stored))

    const s = useReaderDefaultSettings('epub')
    await s.load()

    expect(s.effective.value).toMatchObject({
      letterSpacing: null,
      wordSpacing: null,
      textIndent: null,
    })
    expect(JSON.parse(localStorage.getItem(defaultKey('epub')) ?? '{}')).toMatchObject({
      letterSpacing: null,
      wordSpacing: null,
      textIndent: null,
    })
  })

  it('merges cbx localStorage settings with CBX_READER_DEFAULTS', async () => {
    const stored = { fitMode: 'fit-width', viewMode: 'single' }
    localStorage.setItem(defaultKey('cbx'), JSON.stringify(stored))

    const s = useReaderDefaultSettings<typeof CBX_READER_DEFAULTS>('cbz')
    await s.load()

    expect(s.effective.value).toMatchObject({
      ...CBX_READER_DEFAULTS,
      fitMode: 'fit-width',
    })
  })

  it('falls back to group defaults when localStorage is empty', async () => {
    const s = useReaderDefaultSettings('epub')
    await s.load()

    expect(s.effective.value).toEqual(READER_GROUP_DEFAULTS.epub)
  })
})

describe('useReaderDefaultSettings - update', () => {
  it('merges patch into effective settings', () => {
    const s = useReaderDefaultSettings('epub')
    s.update({ fontSize: 22 } as never)

    expect(s.effective.value).toMatchObject({ fontSize: 22 })
  })

  it('writes merged settings to localStorage', () => {
    const s = useReaderDefaultSettings('epub')
    s.update({ fontSize: 22 } as never)

    const stored = JSON.parse(localStorage.getItem(defaultKey('epub')) ?? 'null')
    expect(stored).toMatchObject({ fontSize: 22 })
  })

  it('patches only the changed field rather than sending a full snapshot', async () => {
    useAuthMock.mockReturnValue({
      user: ref({ id: USER_ID, settings: { syncReaderPreferences: true } }),
    })
    apiMock.mockResolvedValue({ ok: true })

    const s = useReaderDefaultSettings('epub')
    s.update({ fontSize: 22 } as never)

    await flushReaderSettingsSaves()
    expect(apiMock).toHaveBeenCalledWith('/api/v1/reader/defaults/epub', expect.objectContaining({ method: 'PATCH' }))
    expect(sentBody()).toEqual({ set: { fontSize: 22 } })
  })

  it('sends nothing when the patch is empty', () => {
    useAuthMock.mockReturnValue({
      user: ref({ id: USER_ID, settings: { syncReaderPreferences: true } }),
    })
    apiMock.mockResolvedValue({ ok: true })

    const s = useReaderDefaultSettings('epub')
    s.update({} as never)

    expect(apiMock).not.toHaveBeenCalled()
  })
})

describe('useReaderDefaultSettings - reset', () => {
  it('clears settings and removes from localStorage', () => {
    localStorage.setItem(defaultKey('epub'), JSON.stringify({ fontSize: 22 }))

    const s = useReaderDefaultSettings('epub')
    s.reset()

    expect(s.effective.value).toEqual(READER_GROUP_DEFAULTS.epub)
    expect(localStorage.getItem(defaultKey('epub'))).toBeNull()
  })

  it('calls toast.success', () => {
    const s = useReaderDefaultSettings('epub')
    s.reset()

    expect(toastMock.success).toHaveBeenCalledWith('Settings reset to defaults')
  })

  it('calls api() with DELETE when sync is enabled', async () => {
    useAuthMock.mockReturnValue({
      user: ref({ id: USER_ID, settings: { syncReaderPreferences: true } }),
    })
    apiMock.mockResolvedValue({ ok: true })

    const s = useReaderDefaultSettings('epub')
    s.reset()

    await flushReaderSettingsSaves()
    expect(apiMock).toHaveBeenCalledWith(
      expect.stringMatching(/^\/api\/v1\/reader\/defaults\/epub\?changedAt=\d+$/),
      expect.objectContaining({ method: 'DELETE' }),
    )
  })

  it('does not call api() when sync is disabled', () => {
    const s = useReaderDefaultSettings('epub')
    s.reset()

    expect(apiMock).not.toHaveBeenCalled()
  })
})
