import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { COMFORT_FONTS, EPUB_READER_DEFAULTS, type EpubReaderSettings } from '@bookorbit/types'

vi.mock('@/lib/api', () => ({ api: vi.fn<() => Promise<unknown>>(async () => ({ ok: false, json: async () => ({}) })) }))
vi.mock('@/features/auth/composables/useAuth', () => ({ useAuth: () => ({ user: ref({ id: 1, settings: {} }) }) }))

import { useReaderSettings } from '../../../shared/composables/useReaderSettings'
import { resetReaderSettingsSavers } from '../../../shared/lib/reader-settings-saver'
import { comfortPreset } from '../../../comfort/lib/presets'
import type { FoliateRenderer } from '../useFoliate'
import { useReaderLook } from '../useReaderLook'
import { useReaderState } from '../useReaderState'

const BOOK = 77
const DARK_DEFAULT_BG = '#222222'

/** Saved settings as the reader finds them on open: the account defaults and this book's own changes. */
function saved(account: Partial<EpubReaderSettings>, book: Partial<EpubReaderSettings> | null = null) {
  localStorage.setItem('reader:u1:default:epub', JSON.stringify({ ...EPUB_READER_DEFAULTS, ...account }))
  if (book) localStorage.setItem(`reader:u1:book:${BOOK}`, JSON.stringify(book))
}

function savedBookDelta(): Record<string, unknown> | null {
  const raw = localStorage.getItem(`reader:u1:book:${BOOK}`)
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : null
}

/** Opens the book the way the reader does: load the saved settings, then seed and style the renderer. */
async function open() {
  const styles: string[] = []
  const renderer = {
    setAttribute: vi.fn<() => void>(),
    removeAttribute: vi.fn<() => void>(),
    setStyles: (css: string) => styles.push(css),
  } as unknown as FoliateRenderer
  let api!: { look: ReturnType<typeof useReaderLook>; state: ReturnType<typeof useReaderState>; settings: ReturnType<typeof useReaderSettings> }
  const wrapper = mount(
    defineComponent({
      setup() {
        const settings = useReaderSettings(BOOK, 'epub')
        const state = useReaderState()
        const look = useReaderLook({
          readerState: state,
          bookSettings: settings,
          getRenderer: () => renderer,
          layOut: (r) => void look.styleRenderer(r, {}),
          reopen: async () => {},
        })
        api = { look, state, settings }
        return () => null
      },
    }),
  )
  await api.settings.load()
  api.look.loadSaved()
  /** What the page shows now: the last stylesheet the renderer got. */
  const page = () => styles.at(-1) ?? ''
  return { ...api, page, renderer, close: () => wrapper.unmount() }
}

beforeEach(() => localStorage.clear())
afterEach(() => {
  resetReaderSettingsSavers()
  localStorage.clear()
})

describe('account look changes made from the open book', () => {
  it('shows them on the open book at once, and saves them on the account, not on the book', async () => {
    saved({ overrideBookFormatting: true })
    const reader = await open()
    reader.look.applyAccountLook({ fontFamily: 'Georgia, serif', lineHeight: 1.9 })
    expect(reader.state.state.value).toMatchObject({ fontFamily: 'Georgia, serif', lineHeight: 1.9 })
    expect(reader.page()).toContain('Georgia, serif')
    expect(savedBookDelta()).toBeNull()
    expect(JSON.parse(localStorage.getItem('reader:u1:default:epub')!)).toMatchObject({ fontFamily: 'Georgia, serif', lineHeight: 1.9 })
    reader.close()
  })

  it('leaves a value this book pins as it is', async () => {
    saved({ overrideBookFormatting: true }, { fontSize: 28 })
    const reader = await open()
    reader.look.applyAccountLook({ fontSize: 20, lineHeight: 1.9 })
    expect(reader.state.state.value).toMatchObject({ fontSize: 28, lineHeight: 1.9 })
    expect(savedBookDelta()).toEqual({ fontSize: 28 })
    reader.close()
  })

  it('reads a newer account copy saved by another tab', async () => {
    saved({})
    const reader = await open()
    localStorage.setItem('reader:u1:default:epub', JSON.stringify({ ...EPUB_READER_DEFAULTS, fontSize: 23 }))
    await reader.settings.refreshDefaults()
    expect((reader.settings.effective.value as EpubReaderSettings).fontSize).toBe(23)
    reader.close()
  })
})

describe('dropping keys from the open book', () => {
  it('drops what an old preset saved there, page included, and shows the book as its account says', async () => {
    const atkinson = COMFORT_FONTS.find((font) => font.id === 'atkinson-next')!.stack
    saved(
      { overrideBookFormatting: false },
      {
        fontFamily: atkinson,
        fontWeight: 400,
        fontStyle: 'normal',
        lineHeight: 1.7,
        justify: false,
        themeName: 'pale-blue',
        isDark: false,
        footerDisplayMode: 1,
      },
    )
    const reader = await open()
    expect(reader.look.shouldApplyStyles.value).toBe(true)
    reader.look.forgetBookKeys(['fontFamily', 'fontWeight', 'fontStyle', 'lineHeight', 'justify', 'themeName', 'isDark'])
    expect(savedBookDelta()).toEqual({ footerDisplayMode: 1 })
    expect(reader.look.shouldApplyStyles.value).toBe(false)
    expect(reader.state.state.value.fontFamily).toBeNull()
    reader.close()
  })
})

describe('a preset on a book that keeps its own formatting', () => {
  const dyslexiaFont = COMFORT_FONTS.find((font) => font.id === 'opendyslexic')!.stack
  const record = {
    order: 1,
    keys: { fontFamily: { before: null, set: dyslexiaFont }, lineHeight: { before: 1.5, set: 1.8 } },
  }

  it('shows the preset font and spacing, and keeps the rest of the publisher layout', async () => {
    saved({ overrideBookFormatting: false, fontFamily: dyslexiaFont, lineHeight: 1.8, maxColumnCount: 1, comfortPresetDyslexia: record })
    const reader = await open()
    expect(reader.look.shouldApplyStyles.value).toBe(true)
    expect(reader.state.state.value).toMatchObject({ fontFamily: dyslexiaFont, lineHeight: 1.8, maxColumnCount: 2 })
    reader.close()
  })

  it('lets a value the book pins win over the preset', async () => {
    saved({ overrideBookFormatting: false, fontFamily: dyslexiaFont, lineHeight: 1.8, comfortPresetDyslexia: record }, { lineHeight: 1.3 })
    const reader = await open()
    expect(reader.state.state.value).toMatchObject({ fontFamily: dyslexiaFont, lineHeight: 1.3 })
    reader.close()
  })

  it('gives the book its own look back once the preset is off', async () => {
    saved({ overrideBookFormatting: false, fontFamily: dyslexiaFont, lineHeight: 1.8, comfortPresetDyslexia: record })
    const reader = await open()
    reader.look.applyAccountLook({ fontFamily: null, lineHeight: 1.5, comfortPresetDyslexia: null })
    expect(reader.look.shouldApplyStyles.value).toBe(false)
    expect(reader.state.state.value).toMatchObject({ fontFamily: null, lineHeight: 1.5 })
    reader.close()
  })
})

describe('the reader keeps the account dark mode whatever "keep book formatting" says', () => {
  it('opens a book that keeps its formatting dark, with the book typography and the dark page', async () => {
    saved({ isDark: true, overrideBookFormatting: false })
    const reader = await open()
    expect(reader.state.isDark.value).toBe(true)
    expect(reader.state.activeMode.value.bg).toBe(DARK_DEFAULT_BG)
    expect(reader.look.shouldApplyStyles.value).toBe(false)
    expect(reader.page()).toContain(`background: ${DARK_DEFAULT_BG} !important`)
    expect(reader.page()).not.toContain('line-height')
    reader.close()
  })

  it.each(['dyslexia', 'adhd'] as const)('stays dark after the %s preset, and after reopening the book (case C)', async (id) => {
    saved({ isDark: true, overrideBookFormatting: false })
    const reader = await open()
    await reader.look.applyUpdate(comfortPreset(id, reader.state.state.value).look)
    expect(reader.look.shouldApplyStyles.value).toBe(true)
    expect(reader.state.isDark.value).toBe(true)
    expect(reader.page()).toContain(`background: ${DARK_DEFAULT_BG} !important`)
    expect(savedBookDelta()).not.toHaveProperty('isDark')
    reader.close()

    const reopened = await open()
    expect(reopened.state.isDark.value).toBe(true)
    expect(reopened.look.shouldApplyStyles.value).toBe(true)
    expect(reopened.page()).toContain(`background: ${DARK_DEFAULT_BG} !important`)
    reopened.close()
  })

  it('never saves the footer mode on the book just by opening it, so the next open is not a styled light page (case F)', async () => {
    saved({ isDark: true, overrideBookFormatting: false, footerDisplayMode: 1 })
    const reader = await open()
    reader.look.saveFooterMode(1)
    expect(savedBookDelta()).toBeNull()
    reader.look.saveFooterMode(2)
    expect(savedBookDelta()).toEqual({ footerDisplayMode: 2 })
    reader.close()

    const reopened = await open()
    expect(reopened.look.shouldApplyStyles.value).toBe(false)
    expect(reopened.state.isDark.value).toBe(true)
    expect(reopened.page()).toContain(`background: ${DARK_DEFAULT_BG} !important`)
    reopened.close()
  })

  it('shows a dark page chosen on this book only, also when it keeps its formatting', async () => {
    saved({ isDark: false, overrideBookFormatting: false }, { isDark: true })
    const reader = await open()
    expect(reader.state.isDark.value).toBe(true)
    expect(reader.look.shouldApplyStyles.value).toBe(false)
    expect(reader.page()).toContain(`background: ${DARK_DEFAULT_BG} !important`)
    reader.close()
  })

  it('takes the account theme as well as the account dark mode', async () => {
    saved({ isDark: true, themeName: 'sepia', overrideBookFormatting: false })
    const reader = await open()
    expect(reader.state.themeName.value).toBe('sepia')
    expect(reader.state.activeMode.value.bg).toBe('#342e25')
    reader.close()
  })

  it('leaves a light white book exactly as the publisher made it', async () => {
    saved({ isDark: false, themeName: 'default', overrideBookFormatting: false })
    const reader = await open()
    expect(reader.look.shouldApplyStyles.value).toBe(false)
    expect(reader.page()).toBe('')
    reader.close()
  })

  it('still styles every book when "keep book formatting" is off', async () => {
    saved({ isDark: true, overrideBookFormatting: true })
    const reader = await open()
    expect(reader.look.shouldApplyStyles.value).toBe(true)
    expect(reader.page()).toContain('line-height')
    expect(reader.page()).toContain(`background: ${DARK_DEFAULT_BG} !important`)
    reader.close()
  })
})

describe('reset on a book that keeps its formatting (F-02)', () => {
  it('gives the book its own styles back, keeps the account dark page, and does not leave the reader styles on', async () => {
    saved({ isDark: true, overrideBookFormatting: false })
    const reader = await open()
    await reader.look.applyUpdate(comfortPreset('dyslexia', reader.state.state.value).look)
    expect(reader.page()).toContain('line-height')

    await reader.look.resetSettings()
    expect(reader.look.shouldApplyStyles.value).toBe(false)
    expect(reader.state.isDark.value).toBe(true)
    expect(reader.page()).not.toContain('line-height')
    expect(reader.page()).toContain(`background: ${DARK_DEFAULT_BG} !important`)
    expect(savedBookDelta()).toBeNull()
    reader.close()

    const reopened = await open()
    expect(reopened.look.shouldApplyStyles.value).toBe(false)
    reopened.close()
  })
})

describe('books an old preset left on a light page', () => {
  const dyslexiaFont = COMFORT_FONTS.find((font) => font.id === 'opendyslexic')!.stack
  const imprint = { themeName: 'cream', isDark: false, fontFamily: dyslexiaFont, fontSize: 20 }

  it.each([false, true])(
    'open dark with the account dark (keep book formatting: %s), also after reload, and nothing saved is rewritten',
    async (keep) => {
      saved({ isDark: true, overrideBookFormatting: !keep }, imprint)
      const reader = await open()
      expect(reader.state.isDark.value).toBe(true)
      expect(reader.state.fontFamily.value).toBe(dyslexiaFont)
      expect(reader.page()).toContain(`background: ${DARK_DEFAULT_BG} !important`)
      reader.close()
      expect(savedBookDelta()).toEqual(imprint)

      const reopened = await open()
      expect(reopened.state.isDark.value).toBe(true)
      reopened.close()
    },
  )

  it('keeps a light page the reader picked on such a book, after reopening', async () => {
    saved({ isDark: true, overrideBookFormatting: false }, imprint)
    const reader = await open()
    await reader.look.applyUpdate({ isDark: false })
    expect(reader.state.isDark.value).toBe(false)
    reader.close()

    const reopened = await open()
    expect(reopened.state.isDark.value).toBe(false)
    reopened.close()
  })

  it('keeps the cream theme and then a light page picked on such a book, after reopening', async () => {
    saved({ isDark: true, overrideBookFormatting: false }, imprint)
    const reader = await open()
    await reader.look.applyUpdate({ themeName: 'cream' })
    await reader.look.applyUpdate({ isDark: false })
    reader.close()

    const reopened = await open()
    expect(reopened.state.isDark.value).toBe(false)
    expect(reopened.state.themeName.value).toBe('cream')
    reopened.close()
  })

  it('keeps the account theme when only light is picked on such a book, after reopening', async () => {
    saved({ isDark: true, themeName: 'sepia', overrideBookFormatting: false }, imprint)
    const reader = await open()
    await reader.look.applyUpdate({ isDark: false })
    reader.close()
    expect(savedBookDelta()).not.toHaveProperty('themeName')

    const reopened = await open()
    expect(reopened.state.isDark.value).toBe(false)
    expect(reopened.state.themeName.value).toBe('sepia')
    reopened.close()
  })

  it('keeps the font, cream and light picked one by one on an untouched book, after reopening', async () => {
    saved({ isDark: true, overrideBookFormatting: false })
    const reader = await open()
    await reader.look.applyUpdate({ fontFamily: dyslexiaFont })
    await reader.look.applyUpdate({ themeName: 'cream' })
    await reader.look.applyUpdate({ isDark: false })
    reader.close()

    const reopened = await open()
    expect(reopened.state.isDark.value).toBe(false)
    expect(reopened.state.themeName.value).toBe('cream')
    expect(reopened.state.fontFamily.value).toBe(dyslexiaFont)
    reopened.close()
  })

  it('keeps the account page after only the font is changed on such a book, after reopening', async () => {
    saved({ isDark: true, themeName: 'sepia', overrideBookFormatting: false }, imprint)
    const reader = await open()
    await reader.look.applyUpdate({ fontFamily: 'Georgia, serif' })
    reader.close()
    expect(savedBookDelta()).not.toHaveProperty('themeName')
    expect(savedBookDelta()).not.toHaveProperty('isDark')

    const reopened = await open()
    expect(reopened.state.isDark.value).toBe(true)
    expect(reopened.state.themeName.value).toBe('sepia')
    reopened.close()
  })

  it('does not mark a preset or a typography change as a page choice', async () => {
    saved({ isDark: true, overrideBookFormatting: false }, imprint)
    const reader = await open()
    await reader.look.applyUpdate(comfortPreset('dyslexia', reader.state.state.value).look)
    await reader.look.applyUpdate({ fontSize: 24 })
    reader.close()
    expect(savedBookDelta()).not.toHaveProperty('pageChosen')

    const reopened = await open()
    expect(reopened.state.isDark.value).toBe(true)
    reopened.close()
  })

  it('leaves a cream light page with another font as the reader chose it', async () => {
    saved({ isDark: true, overrideBookFormatting: false }, { themeName: 'cream', isDark: false, fontFamily: 'Georgia, serif' })
    const reader = await open()
    expect(reader.state.isDark.value).toBe(false)
    expect(reader.state.themeName.value).toBe('cream')
    reader.close()
  })
})

describe('a book that keeps its formatting looks as before for a light reader', () => {
  it('takes no account layout or typography: flow, size, page width and spread stay the reader defaults', async () => {
    saved({
      isDark: false,
      overrideBookFormatting: false,
      flow: 'scrolled',
      fontSize: 44,
      maxInlineSize: 1000,
      fixedLayoutSpread: 'none',
      fontFamily: 'Georgia, serif',
    })
    const reader = await open()
    expect(reader.state.state.value).toMatchObject({
      flow: 'paginated',
      fontSize: 16,
      maxInlineSize: 720,
      fixedLayoutSpread: 'auto',
      fontFamily: null,
    })
    expect(reader.page()).toBe('')
    reader.close()
  })

  it('takes the layout the reader set on this book, as before', async () => {
    saved({ isDark: false, overrideBookFormatting: false, fontSize: 30 }, { fontSize: 22, flow: 'scrolled' })
    const reader = await open()
    expect(reader.state.state.value).toMatchObject({ fontSize: 22, flow: 'scrolled' })
    reader.close()
  })

  it('takes the reader layout off the renderer after a reset, so the book shows its own layout again', async () => {
    saved({ isDark: false, overrideBookFormatting: false })
    const reader = await open()
    await reader.look.applyUpdate(comfortPreset('dyslexia', reader.state.state.value).look)
    expect(reader.renderer.setAttribute).toHaveBeenCalledWith('gap', expect.any(String))
    const removed = vi.mocked(reader.renderer.removeAttribute)
    removed.mockClear()
    await reader.look.resetSettings()
    for (const name of ['gap', 'max-column-count', 'max-block-size']) expect(removed).toHaveBeenCalledWith(name)
    expect(reader.state.state.value).toMatchObject({ fontSize: 16, fontFamily: null })
    reader.close()
  })
  it('ends a reset with the same renderer layout as a fresh open of the untouched book', async () => {
    saved({ isDark: false, overrideBookFormatting: false })
    const fresh = await open()
    const freshLayout = rendererAttributes(fresh.renderer)
    fresh.close()
    const reader = await open()
    await reader.look.applyUpdate(comfortPreset('dyslexia', reader.state.state.value).look)
    await reader.look.resetSettings()
    expect(rendererAttributes(reader.renderer)).toEqual(freshLayout)
    reader.close()
  })
})

/** The attributes the renderer holds after every call made on it so far, in call order. */
function rendererAttributes(renderer: FoliateRenderer): Record<string, string> {
  const set = vi.mocked(renderer.setAttribute)
  const removed = vi.mocked(renderer.removeAttribute)
  const calls = [
    ...set.mock.calls.map((args, i) => ({ order: set.mock.invocationCallOrder[i], name: args[0], value: args[1] as string | undefined })),
    ...removed.mock.calls.map((args, i) => ({ order: removed.mock.invocationCallOrder[i], name: args[0], value: undefined })),
  ].sort((a, b) => a.order - b.order)
  const attributes: Record<string, string> = {}
  for (const call of calls) {
    if (call.value === undefined) delete attributes[call.name]
    else attributes[call.name] = call.value
  }
  return attributes
}
