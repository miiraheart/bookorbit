import { findComfortFont, type ComfortFont } from '@bookorbit/types'

/**
 * Keys that replace the book's own typography or layout. A book delta holding one of them is shown
 * with the reader's styles even when "keep book formatting" is on. Page colour (`isDark`,
 * `themeName`) is not among them: it applies to every book. Footer mode and the reading aids are
 * not either.
 */
export const BOOK_STYLE_KEYS = [
  'fontSize',
  'lineHeight',
  'paragraphSpacing',
  'letterSpacing',
  'wordSpacing',
  'textIndent',
  'fontFamily',
  'fontWeight',
  'fontStyle',
  'maxColumnCount',
  'gap',
  'maxInlineSize',
  'maxBlockSize',
  'justify',
  'hyphenate',
  'flow',
  'fixedLayoutSpread',
] as const

export function hasBookStyleKeys(settings: Record<string, unknown> | null | undefined): boolean {
  if (!settings) return false
  return BOOK_STYLE_KEYS.some((key) => settings[key] !== undefined)
}

/** The book's own settings without the page keys an old preset left there (read time only, nothing is rewritten). */
export function withoutOldPresetPage<T extends Record<string, unknown>>(delta: T | null): T | null {
  const stale = oldPresetPageKeys(delta)
  if (!delta || stale.length === 0) return delta
  return Object.fromEntries(Object.entries(delta).filter(([key]) => !(stale as string[]).includes(key))) as T
}

/**
 * How a change made on the book is saved. Any change drops the old preset's page keys it does not set, since the
 * reader is already shown the account page for them and a new font would otherwise make them count again. A light,
 * dark or theme choice also carries the mark that tells it from those old keys.
 */
export function bookChangeSave<T extends Record<string, unknown>>(
  patch: T,
  delta: Record<string, unknown> | null | undefined,
): { set: T & { pageChosen?: true }; unset: ('themeName' | 'isDark')[] } {
  const unset = oldPresetPageKeys(delta).filter((key) => patch[key] === undefined)
  if (patch.isDark === undefined && patch.themeName === undefined) return { set: patch, unset }
  return { set: { ...patch, pageChosen: true }, unset }
}

/** What the Dyslexia and ADHD presets wrote into a book before 13 Dec 2026 (commit ec1166a2a). */
const OLD_PRESET_IMPRINTS: { font: ComfortFont['id']; themeName: string }[] = [
  { font: 'opendyslexic', themeName: 'cream' },
  { font: 'atkinson-next', themeName: 'pale-blue' },
]

/**
 * The page keys an old preset left in a book delta, which keep that book light whatever the
 * account says. Only an exact imprint counts: the preset's theme, `isDark` false and that preset's
 * font together, on a book the reader never picked a page on. Anything else is treated as the reader's own
 * choice and returns nothing.
 */
export function oldPresetPageKeys(delta: Record<string, unknown> | null | undefined): ('themeName' | 'isDark')[] {
  if (!delta || delta.isDark !== false || delta.pageChosen === true) return []
  const font = findComfortFont(typeof delta.fontFamily === 'string' ? delta.fontFamily : null)?.id
  const imprint = OLD_PRESET_IMPRINTS.find((preset) => preset.themeName === delta.themeName && preset.font === font)
  return imprint ? ['themeName', 'isDark'] : []
}
