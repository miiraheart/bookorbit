import {
  COMFORT_PRESET_RECORD_KEY,
  CUSTOM_THEMES_MAX,
  MAX_LINE_CHARS_MAX,
  MAX_LINE_CHARS_MIN,
  READ_ALONG_HIGHLIGHT_UNITS,
  READ_ALONG_LYRICS_SCALE_MAX,
  READ_ALONG_LYRICS_SCALE_MIN,
  READ_ALONG_OPACITY_MAX,
  READ_ALONG_OPACITY_MIN,
  READ_ALONG_RATE_MAX,
  READ_ALONG_RATE_MIN,
  READ_ALONG_SLEEP_MAX_MINUTES,
  isComfortPresetRecord,
  isCustomReaderTheme,
  isHexColor,
  type CustomReaderTheme,
  type EpubComfortSettings,
  type ReadAlongHighlightUnit,
} from '@bookorbit/types'

const BOOLEAN_KEYS = [
  'readAlongScrolledView',
  'readAlongLyrics',
  'bionicReading',
  'readingRuler',
  'lineFocus',
  'plainAlignment',
] as const satisfies readonly (keyof EpubComfortSettings)[]

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

function sanitizeThemes(value: unknown): CustomReaderTheme[] | null {
  if (!Array.isArray(value)) return null
  const seen = new Set<string>()
  const themes: CustomReaderTheme[] = []
  for (const theme of value) {
    if (!isCustomReaderTheme(theme) || seen.has(theme.id)) continue
    seen.add(theme.id)
    themes.push({ id: theme.id, name: theme.name, bg: theme.bg, fg: theme.fg, link: theme.link, highlight: theme.highlight })
  }
  return themes.slice(0, CUSTOM_THEMES_MAX)
}

/** Keeps only the comfort and read-along keys whose values the server would also accept. */
export function sanitizeEpubComfortSettings(settings: Record<string, unknown>): Partial<EpubComfortSettings> {
  const out: Partial<EpubComfortSettings> = {}

  if (inRange(settings.readAlongRate, READ_ALONG_RATE_MIN, READ_ALONG_RATE_MAX)) out.readAlongRate = settings.readAlongRate
  if (Number.isInteger(settings.readAlongSleepMinutes) && inRange(settings.readAlongSleepMinutes, 0, READ_ALONG_SLEEP_MAX_MINUTES)) {
    out.readAlongSleepMinutes = settings.readAlongSleepMinutes
  }
  if (settings.readAlongHighlightColor === null || isHexColor(settings.readAlongHighlightColor)) {
    out.readAlongHighlightColor = settings.readAlongHighlightColor
  }
  const style = settings.readAlongHighlightStyle
  if (style === 'filled' || style === 'underline' || style === 'outline' || style === 'bold') out.readAlongHighlightStyle = style
  const unit = settings.readAlongHighlightUnit
  if (READ_ALONG_HIGHLIGHT_UNITS.includes(unit as ReadAlongHighlightUnit)) out.readAlongHighlightUnit = unit as ReadAlongHighlightUnit
  if (inRange(settings.readAlongHighlightOpacity, READ_ALONG_OPACITY_MIN, READ_ALONG_OPACITY_MAX)) {
    out.readAlongHighlightOpacity = settings.readAlongHighlightOpacity
  }
  if (settings.readAlongFollow === 'middle' || settings.readAlongFollow === 'upper') out.readAlongFollow = settings.readAlongFollow
  if (inRange(settings.readAlongLyricsScale, READ_ALONG_LYRICS_SCALE_MIN, READ_ALONG_LYRICS_SCALE_MAX)) {
    out.readAlongLyricsScale = settings.readAlongLyricsScale
  }
  for (const key of BOOLEAN_KEYS) {
    const value = settings[key]
    if (typeof value === 'boolean') out[key] = value
  }
  if (
    settings.maxLineChars === null ||
    (Number.isInteger(settings.maxLineChars) && inRange(settings.maxLineChars, MAX_LINE_CHARS_MIN, MAX_LINE_CHARS_MAX))
  ) {
    out.maxLineChars = settings.maxLineChars as number | null
  }
  const themes = sanitizeThemes(settings.customThemes)
  if (themes) out.customThemes = themes
  for (const key of Object.values(COMFORT_PRESET_RECORD_KEY)) {
    const record = settings[key]
    if (record === null || isComfortPresetRecord(record)) out[key] = record
  }

  return out
}
