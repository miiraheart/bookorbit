import { computed, ref } from 'vue'
import type { EpubReaderSettings } from '@bookorbit/types'
import type { useReaderSettings } from '../../shared/composables/useReaderSettings'
import { BOOK_STYLE_KEYS, hasBookStyleKeys, bookChangeSave } from '../lib/book-look'
import { presetHeldKeys } from '../../comfort/lib/preset-records'
import type { FoliateRenderer } from './useFoliate'
import { READER_STATE_DEFAULTS, type ApplyReaderStateOptions, type ReaderState, type useReaderState } from './useReaderState'

/** Renderer attributes the reader's styles set and a book keeping its own layout leaves to foliate. */
const READER_LAYOUT_ATTRIBUTES = ['gap', 'max-column-count', 'max-block-size', 'margin'] as const

export interface ReaderLookOptions {
  readerState: ReturnType<typeof useReaderState>
  bookSettings: ReturnType<typeof useReaderSettings>
  getRenderer: () => FoliateRenderer | null
  /** Lays the renderer out again for the current state. */
  layOut: (renderer: FoliateRenderer) => void
  /** Opens the book again at the same place, for a change of fixed-layout spread. */
  reopen: () => Promise<void>
}

/**
 * The look of the book being read: what the reader shows, and whether the book's own styles are
 * replaced. The reader always holds the effective settings (account defaults, then this book's own
 * changes), so dark mode and the page theme are known even when the book keeps its formatting.
 * Only typography and layout changes switch the book's own styles off; page colour never does.
 */
export function useReaderLook(options: ReaderLookOptions) {
  const { readerState, bookSettings } = options
  const shouldApplyStyles = ref(true)
  /** The reader paints the page: either it styles the book, or the page colour is not plain white. */
  const pageColoured = computed(() => shouldApplyStyles.value || readerState.forcesPageColour.value)

  const setters: Record<keyof ReaderState, (value: unknown) => void> = {
    fontSize: (v) => readerState.setFontSize(v as number),
    lineHeight: (v) => readerState.setLineHeight(v as number),
    paragraphSpacing: (v) => readerState.setParagraphSpacing(v as number),
    letterSpacing: (v) => readerState.setLetterSpacing(v as number | null),
    wordSpacing: (v) => readerState.setWordSpacing(v as number | null),
    textIndent: (v) => readerState.setTextIndent(v as number | null),
    fontFamily: (v) => readerState.setFontFamily(v as string | null),
    fontWeight: (v) => readerState.setFontWeight(v as number),
    fontStyle: (v) => readerState.setFontStyle(v as EpubReaderSettings['fontStyle']),
    maxColumnCount: (v) => readerState.setMaxColumnCount(v as number),
    gap: (v) => readerState.setGap(v as number),
    maxInlineSize: (v) => readerState.setMaxInlineSize(v as number),
    maxBlockSize: (v) => readerState.setMaxBlockSize(v as number),
    justify: (v) => readerState.setJustify(v as boolean),
    hyphenate: (v) => readerState.setHyphenate(v as boolean),
    isDark: (v) => readerState.setIsDark(v as boolean),
    themeName: (v) => readerState.setThemeName(v as string),
    flow: (v) => readerState.setFlow(v as ReaderState['flow']),
    fixedLayoutSpread: (v) => readerState.setFixedLayoutSpread(v as EpubReaderSettings['fixedLayoutSpread']),
  }

  function effective(): EpubReaderSettings {
    return bookSettings.effective.value as EpubReaderSettings
  }

  /**
   * Gives the renderer the reader's styles, or, for a book that keeps its own formatting, only the
   * page colours and the layout read-along or large text ask for. The latter leaves the renderer
   * exactly as a fresh open does, whatever was shown before.
   */
  function styleRenderer(renderer: FoliateRenderer, layout: ApplyReaderStateOptions) {
    if (shouldApplyStyles.value) {
      readerState.applyToRenderer(renderer, layout)
      return
    }
    // The book's own layout: what the reader's styles set is taken back, so foliate's defaults apply.
    for (const name of READER_LAYOUT_ATTRIBUTES) renderer.removeAttribute(name)
    if (layout.maxInlineSize) renderer.setAttribute('max-inline-size', `${Math.min(readerState.state.value.maxInlineSize, layout.maxInlineSize)}px`)
    else renderer.removeAttribute('max-inline-size')
    if (layout.flow === 'scrolled') renderer.setAttribute('flow', 'scrolled')
    else renderer.removeAttribute('flow')
    if (typeof renderer.setStyles === 'function') renderer.setStyles(readerState.generatePageColourCSS())
  }

  /** Sets the reader state (and lays the renderer out again) without saving anything. */
  function seedState(partial: Partial<ReaderState>) {
    for (const [key, value] of Object.entries(partial)) setters[key as keyof ReaderState]?.(value)
    const renderer = options.getRenderer()
    if (renderer) options.layOut(renderer)
  }

  /**
   * Seeds what the saved settings mean for this book. A book that keeps its formatting takes only its
   * page colour from the account; its look is the reader's own defaults plus what was changed on it.
   */
  function seedSaved() {
    const settings = effective()
    if (settings.overrideBookFormatting) {
      seedState(settings)
      return
    }
    const delta = (bookSettings.bookDelta.value ?? {}) as Record<string, unknown>
    const bookStyles = Object.fromEntries(BOOK_STYLE_KEYS.filter((key) => delta[key] !== undefined).map((key) => [key, delta[key]]))
    seedState({ ...READER_STATE_DEFAULTS, ...presetStyles(), ...bookStyles, isDark: settings.isDark, themeName: settings.themeName })
  }

  /** On a book that keeps its formatting, a preset that is on still applies its own look, like a book change. */
  function presetStyles(): Partial<ReaderState> {
    const account = bookSettings.accountDefaults.value as EpubReaderSettings
    const source = account as unknown as Record<string, unknown>
    const keys = presetHeldKeys(account).filter((key) => Object.hasOwn(READER_STATE_DEFAULTS, key))
    return Object.fromEntries(keys.map((key) => [key, source[key]])) as Partial<ReaderState>
  }

  /** The reader styles the book: the account says so, the book has its own look changes, or a preset is on. */
  function readerStylesBook(): boolean {
    return effective().overrideBookFormatting || hasBookStyleKeys(bookSettings.bookDelta.value) || Object.keys(presetStyles()).length > 0
  }

  /** On open, after the saved settings were loaded. */
  function loadSaved() {
    shouldApplyStyles.value = readerStylesBook()
    seedSaved()
  }

  /** A change the reader made in this book: shown at once and saved on the book. */
  async function applyUpdate(partial: Partial<ReaderState>) {
    const reopenForSpread = partial.fixedLayoutSpread !== undefined && partial.fixedLayoutSpread !== readerState.state.value.fixedLayoutSpread
    if (hasBookStyleKeys(partial)) shouldApplyStyles.value = true
    seedState(partial)
    const { set, unset } = bookChangeSave(partial, bookSettings.bookDelta.value)
    bookSettings.updateBookSettings(set, unset)
    if (reopenForSpread) await options.reopen()
  }

  /** Drops this book's own changes: the book goes back to the account settings and, if kept, its own formatting. */
  async function resetSettings() {
    const previousSpread = readerState.state.value.fixedLayoutSpread
    bookSettings.resetBookSettings()
    shouldApplyStyles.value = readerStylesBook()
    seedSaved()
    if (readerState.state.value.fixedLayoutSpread !== previousSpread) await options.reopen()
  }

  /**
   * A change saved on the account from the open book (a preset): shown here at once, under whatever
   * this book pins, the way the next book will open.
   */
  function applyAccountLook(patch: Partial<EpubReaderSettings>) {
    bookSettings.updateDefaultSettings(patch)
    shouldApplyStyles.value = readerStylesBook()
    seedSaved()
  }

  /** Drops some of this book's own keys, so the book follows the account for them again. */
  function forgetBookKeys(keys: string[]) {
    bookSettings.updateBookSettings({}, keys)
    shouldApplyStyles.value = readerStylesBook()
    seedSaved()
  }

  /** Footer mode is saved on the book only when the reader changes it, never by opening the book. */
  function saveFooterMode(mode: EpubReaderSettings['footerDisplayMode']) {
    if (mode !== effective().footerDisplayMode) bookSettings.updateBookSettings({ footerDisplayMode: mode })
  }

  return { shouldApplyStyles, pageColoured, styleRenderer, loadSaved, applyUpdate, applyAccountLook, forgetBookKeys, resetSettings, saveFooterMode }
}
