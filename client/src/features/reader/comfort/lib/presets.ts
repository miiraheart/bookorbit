import {
  COMFORT_FONTS,
  EPUB_FONT_SIZE_MAX,
  type ComfortFont,
  type ComfortPresetId,
  type EpubComfortSettings,
  type EpubReaderSettings,
} from '@bookorbit/types'

export type { ComfortPresetId }

/** What a preset writes into the account defaults; see `useComfortPresets` for how it is turned off. */
export interface ComfortPreset {
  look: Partial<EpubReaderSettings>
  comfort: Partial<EpubComfortSettings>
}

const DYSLEXIA_MIN_SIZE = 20

function font(id: ComfortFont['id']): string {
  return COMFORT_FONTS.find((candidate) => candidate.id === id)!.stack
}

/**
 * One tap sets these values and nothing else; every one of them stays editable afterwards. The page
 * colour and the light or dark choice are the reader's own and never part of a preset.
 */
export function comfortPreset(id: ComfortPresetId, current: Pick<EpubReaderSettings, 'fontSize'>): ComfortPreset {
  if (id === 'dyslexia') {
    return {
      look: {
        fontFamily: font('opendyslexic'),
        fontWeight: 400,
        fontStyle: 'normal',
        fontSize: Math.min(EPUB_FONT_SIZE_MAX, Math.max(current.fontSize, DYSLEXIA_MIN_SIZE)),
        lineHeight: 1.8,
        ...SPACING_PRESETS.wide,
        paragraphSpacing: 1,
        justify: false,
        hyphenate: false,
      },
      comfort: { plainAlignment: true, maxLineChars: 65 },
    }
  }
  return {
    look: {
      fontFamily: font('atkinson-next'),
      fontWeight: 400,
      fontStyle: 'normal',
      lineHeight: 1.7,
      justify: false,
    },
    comfort: { lineFocus: true, bionicReading: true, maxLineChars: 70 },
  }
}

/** Extra letter and word spacing in two steps; `null` gives the book's own spacing back. */
export const SPACING_PRESETS = {
  off: { letterSpacing: null, wordSpacing: null },
  wide: { letterSpacing: 0.05, wordSpacing: 0.15 },
  wider: { letterSpacing: 0.1, wordSpacing: 0.3 },
} as const satisfies Record<string, Pick<EpubReaderSettings, 'letterSpacing' | 'wordSpacing'>>

export type SpacingPresetId = keyof typeof SPACING_PRESETS

export function activeSpacingPreset(state: Pick<EpubReaderSettings, 'letterSpacing' | 'wordSpacing'>): SpacingPresetId | null {
  for (const [id, values] of Object.entries(SPACING_PRESETS) as [SpacingPresetId, (typeof SPACING_PRESETS)[SpacingPresetId]][]) {
    if (values.letterSpacing === state.letterSpacing && values.wordSpacing === state.wordSpacing) return id
  }
  return null
}

/** Text size steps: one pixel up to 24, then two, then four, so 72 is a few taps away. */
export function nextFontSize(size: number, direction: 1 | -1, min: number, max: number): number {
  const step = (value: number) => (value >= 40 ? 4 : value >= 24 ? 2 : 1)
  const next = direction > 0 ? size + step(size) : size - step(size - 1)
  return Math.max(min, Math.min(max, next))
}
