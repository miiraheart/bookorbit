import { EPUB_COMFORT_DEFAULTS, EPUB_COMFORT_KEYS, type EpubComfortSettings, type EpubReaderSettings } from '@bookorbit/types'

/** The read-along and comfort values out of a full or partial epub settings object. */
export function pickComfort(settings: Partial<EpubReaderSettings>): EpubComfortSettings {
  const out = { ...EPUB_COMFORT_DEFAULTS }
  for (const key of EPUB_COMFORT_KEYS) {
    if (settings[key] !== undefined) (out as Record<string, unknown>)[key] = settings[key]
  }
  return out
}
