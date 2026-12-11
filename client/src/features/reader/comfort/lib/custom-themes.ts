import { CUSTOM_THEME_PREFIX, CUSTOM_THEMES_MAX, type CustomReaderTheme } from '@bookorbit/types'
import { allBuiltInThemes, themes, type Theme } from '../../epub/constants/themes'
import { relativeLuminance } from './contrast'

const DARK_PAGE_LUMINANCE = 0.2

export function customThemeName(id: string): string {
  return `${CUSTOM_THEME_PREFIX}${id}`
}

export function customThemeToTheme(custom: CustomReaderTheme): Theme {
  const mode = { fg: custom.fg, bg: custom.bg, link: custom.link }
  return {
    name: customThemeName(custom.id),
    labelKey: '',
    label: custom.name,
    light: mode,
    dark: mode,
    highlight: custom.highlight,
    forceDark: relativeLuminance(custom.bg) < DARK_PAGE_LUMINANCE,
  }
}

/** The theme a stored name points at: built-in, comfort or one of the reader's own. */
export function resolveTheme(name: string, customThemes: readonly CustomReaderTheme[]): Theme {
  const builtIn = allBuiltInThemes.find((theme) => theme.name === name)
  if (builtIn) return builtIn
  const custom = name.startsWith(CUSTOM_THEME_PREFIX) ? customThemes.find((theme) => customThemeName(theme.id) === name) : undefined
  return custom ? customThemeToTheme(custom) : themes[0]!
}

export function newCustomThemeId(existing: readonly CustomReaderTheme[], now = Date.now()): string {
  const taken = new Set(existing.map((theme) => theme.id))
  let id = `t-${now.toString(36)}`
  for (let i = 1; taken.has(id); i++) id = `t-${now.toString(36)}-${i}`
  return id
}

export function canAddCustomTheme(existing: readonly CustomReaderTheme[]): boolean {
  return existing.length < CUSTOM_THEMES_MAX
}
