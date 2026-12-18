import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { EPUB_COMFORT_DEFAULTS, EPUB_FONT_SIZE_MAX, EPUB_READER_DEFAULTS, type CustomReaderTheme, type EpubReaderSettings } from '@bookorbit/types'

const apiMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => Promise<unknown>>())
vi.mock('@/lib/api', () => ({ api: apiMock }))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn<() => void>(), error: vi.fn<() => void>() } }))
const user = vi.hoisted(() => ({ value: { id: 1, settings: { syncReaderPreferences: true } } as unknown }))
vi.mock('@/features/auth/composables/useAuth', () => ({ useAuth: () => ({ user: ref(user.value) }) }))

import { useReaderSettings } from '../../shared/composables/useReaderSettings'
import { flushReaderSettingsSaves, resetReaderSettingsSavers } from '../../shared/lib/reader-settings-saver'
import { sanitizeEpubComfortSettings } from '../../shared/lib/sanitize-epub-comfort'
import { sentChange } from '../../shared/lib/__tests__/fake-reader-server'
import { useReaderState } from '../../epub/composables/useReaderState'
import { pickComfort } from '../lib/pick-comfort'

const epub = (settings: { effective: { value: unknown } }) => settings.effective.value as EpubReaderSettings

const calm: CustomReaderTheme = { id: 'calm-1', name: 'Calm', bg: '#f4efe4', fg: '#2b2620', link: '#1f5f8b', highlight: '#ffd54f' }

function patchCalls(path: string) {
  return apiMock.mock.calls
    .filter(([url, init]) => url === path && (init as RequestInit | undefined)?.method === 'PATCH')
    .map(([url, init]) => sentChange(url as string, init as RequestInit).body as { set: Record<string, unknown> })
}

beforeEach(() => {
  localStorage.clear()
  apiMock.mockReset()
  apiMock.mockResolvedValue({ ok: false, json: async () => ({}) })
})

afterEach(async () => {
  await flushReaderSettingsSaves()
  resetReaderSettingsSavers()
})

describe('read-along settings persistence', () => {
  it('saves a read-along change for the account, on the server and on this device, and reads it back in another book', async () => {
    const first = useReaderSettings(10, 'epub')
    await first.load()
    first.updateAccountSettings({ readAlongRate: 1.75, readAlongLyrics: true, readAlongHighlightStyle: 'underline', customThemes: [calm] })

    await flushReaderSettingsSaves()
    expect(patchCalls('/api/v1/reader/defaults/epub')).toEqual([
      { set: { readAlongRate: 1.75, readAlongLyrics: true, readAlongHighlightStyle: 'underline', customThemes: [calm] } },
    ])
    expect(first.bookDelta.value).toBeNull()

    const stored = JSON.parse(localStorage.getItem('reader:u1:default:epub') ?? '{}')
    apiMock.mockImplementation(async (url: unknown) =>
      url === '/api/v1/reader/defaults' ? { ok: true, json: async () => ({ epub: stored }) } : { ok: false, json: async () => ({}) },
    )
    localStorage.clear()

    const other = useReaderSettings(11, 'epub')
    await other.load()
    const comfort = pickComfort(epub(other))
    expect(comfort.readAlongRate).toBe(1.75)
    expect(comfort.readAlongLyrics).toBe(true)
    expect(comfort.readAlongHighlightStyle).toBe('underline')
    expect(comfort.customThemes).toEqual([calm])
  })

  it('also updates a book that pins the key, so the change shows there', async () => {
    localStorage.setItem('reader:u1:book:12', JSON.stringify({ lineFocus: false, fontSize: 20 }))
    const settings = useReaderSettings(12, 'epub')
    await settings.load()
    settings.updateAccountSettings({ lineFocus: true, bionicReading: true })

    expect(settings.bookDelta.value).toEqual({ lineFocus: true, fontSize: 20 })
    await flushReaderSettingsSaves()
    expect(patchCalls('/api/v1/reader/preferences/12')).toEqual([{ set: { lineFocus: true } }])
    expect(pickComfort(epub(settings))).toMatchObject({ lineFocus: true, bionicReading: true })
  })

  it('keeps every comfort default through the sanitizer and drops unsafe values', () => {
    expect(sanitizeEpubComfortSettings({ ...EPUB_COMFORT_DEFAULTS })).toEqual(EPUB_COMFORT_DEFAULTS)
    expect(
      sanitizeEpubComfortSettings({
        readAlongHighlightColor: 'red;}',
        readAlongRate: 9,
        maxLineChars: 12,
        readAlongHighlightStyle: 'blink',
        readAlongHighlightUnit: 'paragraph',
        customThemes: [calm, { ...calm }, { ...calm, id: 'x2', bg: 'url(x)' }],
      }),
    ).toEqual({ customThemes: [calm] })
    expect(sanitizeEpubComfortSettings({ readAlongHighlightUnit: 'word' })).toEqual({ readAlongHighlightUnit: 'word' })
  })

  it('walks every epub default through the client sanitizer unchanged', async () => {
    localStorage.setItem('reader:u1:default:epub', JSON.stringify(EPUB_READER_DEFAULTS))
    const settings = useReaderSettings(13, 'epub')
    await settings.load()
    expect(settings.effective.value).toEqual(EPUB_READER_DEFAULTS)
  })
})

describe('font family safety', () => {
  it('keeps family names and stacks, and drops anything that could break out of the stylesheet', async () => {
    localStorage.setItem('reader:u1:book:16', JSON.stringify({ fontFamily: 'serif; } body { display: none' }))
    const unsafe = useReaderSettings(16, 'epub')
    await unsafe.load()
    expect(epub(unsafe).fontFamily).toBeNull()

    localStorage.setItem('reader:u1:book:17', JSON.stringify({ fontFamily: '__userfont_my_font' }))
    const safe = useReaderSettings(17, 'epub')
    await safe.load()
    expect(epub(safe).fontFamily).toBe('__userfont_my_font')
  })

  it('never writes an unsafe family into the chapter stylesheet', () => {
    const state = useReaderState()
    state.setFontFamily('x } html { background: url(evil)')
    expect(state.generateCSS()).not.toContain('url(evil)')
    state.setFontFamily('BoComfortLexend, sans-serif')
    expect(state.generateCSS()).toContain('font-family: BoComfortLexend, sans-serif !important')
  })
})

describe('font size 72', () => {
  it('clamps the reader size to the new maximum', () => {
    const state = useReaderState()
    state.setFontSize(72)
    expect(state.fontSize.value).toBe(72)
    state.setFontSize(400)
    expect(state.fontSize.value).toBe(EPUB_FONT_SIZE_MAX)
    expect(EPUB_FONT_SIZE_MAX).toBe(72)
  })

  it('keeps a stored 72 and drops a stored 73', async () => {
    localStorage.setItem('reader:u1:book:14', JSON.stringify({ fontSize: 72 }))
    const kept = useReaderSettings(14, 'epub')
    await kept.load()
    expect(epub(kept).fontSize).toBe(72)

    localStorage.setItem('reader:u1:book:15', JSON.stringify({ fontSize: 73 }))
    const dropped = useReaderSettings(15, 'epub')
    await dropped.load()
    expect(epub(dropped).fontSize).toBe(EPUB_READER_DEFAULTS.fontSize)
  })

  it('caps the renderer columns, never the saved count', () => {
    const state = useReaderState()
    state.setMaxColumnCount(2)
    const renderer = { setAttribute: vi.fn<(name: string, value: string) => void>(), removeAttribute: vi.fn<(name: string) => void>() }
    state.applyToRenderer(renderer, { flow: 'paginated', maxColumnCount: 1 })
    expect(renderer.setAttribute).toHaveBeenCalledWith('max-column-count', '1')
    expect(state.maxColumnCount.value).toBe(2)
  })
})
