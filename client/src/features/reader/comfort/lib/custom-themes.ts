import { CUSTOM_THEME_PREFIX, CUSTOM_THEMES_MAX, type CustomReaderTheme } from '@bookorbit/types'
import { allBuiltInThemes, themes, type Theme } from '../../epub/constants/themes'
import { isDarkPage } from './contrast'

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
    forceDark: isDarkPage(custom.bg),
  }
}

/** What picking a theme changes: a dark-only palette also flips the reader to dark, so the switch and the chrome match the page. */
export function themeSelection(theme: Theme): { themeName: string; isDark?: boolean } {
  return theme.forceDark ? { themeName: theme.name, isDark: true } : { themeName: theme.name }
}

/** The theme a stored name points at: built-in, comfort or one of the reader's own. */
/** The theme the grid shows as chosen: Default when the chosen custom page colour was deleted. */
export function shownThemeName(name: string, customThemes: readonly CustomReaderTheme[]): string {
  if (!name.startsWith(CUSTOM_THEME_PREFIX)) return name
  return customThemes.some((theme) => customThemeName(theme.id) === name) ? name : 'default'
}

export function resolveTheme(name: string, customThemes: readonly CustomReaderTheme[]): Theme {
  const builtIn = allBuiltInThemes.find((theme) => theme.name === name)
  if (builtIn) return builtIn
  const custom = name.startsWith(CUSTOM_THEME_PREFIX) ? customThemes.find((theme) => customThemeName(theme.id) === name) : undefined
  return custom ? customThemeToTheme(custom) : themes[0]!
}

function randomPart(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(4))
  return Array.from(bytes, (byte) => (byte % 36).toString(36)).join('')
}

/**
 * The time and a random part: two devices adding a theme in the same millisecond must not pick the
 * same id, since the server merges the list by id.
 */
export function newCustomThemeId(existing: readonly CustomReaderTheme[], now = Date.now(), random = randomPart()): string {
  const taken = new Set(existing.map((theme) => theme.id))
  const base = `t-${now.toString(36)}-${random}`
  let id = base
  for (let i = 1; taken.has(id); i++) id = `${base}-${i}`
  return id
}

export function canAddCustomTheme(existing: readonly CustomReaderTheme[]): boolean {
  return existing.length < CUSTOM_THEMES_MAX
}
