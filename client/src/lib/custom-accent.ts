import { CUSTOM_ACCENT_LIMITS, type CustomAccent } from '@bookorbit/types'
import { contrastRatio } from './color-contrast'
import { hexToOklch, oklchToHex, oklchToLinearRgb } from './css-color'

export interface OklchValue {
  l: number
  c: number
  h: number
}

export type AccentMode = 'light' | 'dark'
export type AccentInk = 'light' | 'dark'

/** The near-white and near-black text every preset accent uses. */
export const ACCENT_INK: Record<AccentInk, string> = {
  light: oklchToHex(0.985, 0, 0),
  dark: oklchToHex(0.145, 0, 0),
}

/**
 * The lightest and darkest page each mode can show (BookOrbit and Nostalgia grounds, dark with the
 * brightness slider at both ends): a fill is checked against the worst of them.
 */
export const ACCENT_PAGE_GROUNDS: Record<AccentMode, string[]> = {
  light: [oklchToHex(0.99, 0, 0), oklchToHex(0.94, 0, 0)],
  dark: [oklchToHex(0.107, 0, 0), oklchToHex(0.33, 0, 0)],
}

const TEXT_CONTRAST = 4.5
const FILL_CONTRAST = 3
/** Below this chroma the colour reads as grey, and the surfaces stay neutral like the White and Grey presets. */
export const NEUTRAL_CHROMA = 0.03
/** Fitted on the 62 coloured presets: dark lightness from light lightness, largest miss 0.038. */
const DARK_L = (lightL: number) => 0.468 + 0.485 * lightL
const DARK_C_SHARE = 0.85
/** Dark text on a dark-mode accent below this would sit too close to the page. */
const DARK_MIN_L = 0.6

const round = (value: number, places = 4) => Math.round(value * 10 ** places) / 10 ** places

export function inSrgbGamut({ l, c, h }: OklchValue): boolean {
  return oklchToLinearRgb(l, c, h).every((channel) => channel >= -1e-6 && channel <= 1 + 1e-6)
}

/** The most chroma sRGB can show at this lightness and hue. */
export function maxSrgbChroma(l: number, h: number): number {
  let low = 0
  let high: number = CUSTOM_ACCENT_LIMITS.c.max
  if (inSrgbGamut({ l, c: high, h })) return high
  for (let i = 0; i < 30; i++) {
    const mid = (low + high) / 2
    if (inSrgbGamut({ l, c: mid, h })) low = mid
    else high = mid
  }
  return low
}

function clampToSrgb(color: OklchValue): OklchValue {
  return { ...color, c: Math.min(color.c, maxSrgbChroma(color.l, color.h)) }
}

/**
 * Her colour as stored: inside the limits, with the intensity she chose. A screen that cannot show it
 * maps it, as it maps the presets; trimming it to sRGB here would lose it each time a slider moved.
 */
export function normalizedCustomAccent(color: OklchValue): CustomAccent {
  const l = Math.min(CUSTOM_ACCENT_LIMITS.l.max, Math.max(CUSTOM_ACCENT_LIMITS.l.min, color.l))
  const h = ((color.h % 360) + 360) % 360
  const c = Math.max(CUSTOM_ACCENT_LIMITS.c.min, Math.min(color.c, CUSTOM_ACCENT_LIMITS.c.max))
  return { h: round(h, 2), c: round(c), l: round(l) }
}

function inkRatio(color: OklchValue, ink: AccentInk): number {
  return contrastRatio(oklchToHex(color.l, color.c, color.h), ACCENT_INK[ink])
}

function bestInk(color: OklchValue): { ink: AccentInk; ratio: number } {
  const light = inkRatio(color, 'light')
  const dark = inkRatio(color, 'dark')
  return light >= dark ? { ink: 'light', ratio: light } : { ink: 'dark', ratio: dark }
}

/** The dark-mode colour, derived as the presets derive theirs, always read with dark text. */
export function darkAccentOf(color: OklchValue): OklchValue {
  let l = Math.max(DARK_MIN_L, DARK_L(color.l))
  let dark = { l, c: color.c * DARK_C_SHARE, h: color.h }
  while (inkRatio(dark, 'dark') < TEXT_CONTRAST && l < 0.98) {
    l += 0.01
    dark = { l, c: color.c * DARK_C_SHARE, h: color.h }
  }
  return dark
}

export interface CustomAccentPaint {
  light: { primary: OklchValue; ink: AccentInk }
  dark: { primary: OklchValue; ink: AccentInk }
  /** The light-mode brightness had to move so its text can be read. */
  adjusted: boolean
  /** Grey enough that the surfaces stay neutral. */
  neutral: boolean
}

/**
 * What a reader's own colour paints in each mode: the colour as chosen, as the presets are painted.
 * Contrast is measured on what an sRGB screen shows of it (`oklchToHex` clips as the browser does).
 * The text on it is whichever near-white or near-black reads at 4.5:1; only when neither does, the
 * brightness moves the smallest step that lets one read.
 */
export function customAccentPaint(chosen: OklchValue): CustomAccentPaint {
  const color = { l: chosen.l, c: chosen.c, h: chosen.h }
  let light = { primary: color, ink: bestInk(color).ink }
  let adjusted = false
  if (bestInk(color).ratio < TEXT_CONTRAST) {
    adjusted = true
    for (let step = 0.005; step <= 0.6; step += 0.005) {
      const found = [color.l - step, color.l + step]
        .filter((l) => l > 0.05 && l < 0.99)
        .map((l) => ({ ...color, l }))
        .map((primary) => ({ primary, ...bestInk(primary) }))
        .find((candidate) => candidate.ratio >= TEXT_CONTRAST)
      if (found) {
        light = { primary: found.primary, ink: found.ink }
        break
      }
    }
  }
  return {
    light,
    dark: { primary: darkAccentOf(color), ink: 'dark' },
    adjusted,
    // Grey as a screen shows it: a vivid choice at a brightness where sRGB holds almost no colour is grey too.
    neutral: clampToSrgb(color).c < NEUTRAL_CHROMA,
  }
}

/** How far the accent fill stands from the closest page of a mode. */
export function fillContrast(chosen: OklchValue, mode: AccentMode): number {
  const { primary } = customAccentPaint(chosen)[mode]
  const fill = oklchToHex(primary.l, primary.c, primary.h)
  return Math.min(...ACCENT_PAGE_GROUNDS[mode].map((ground) => contrastRatio(fill, ground)))
}

/** Her colour darkened just enough to stand 3:1 from every light page, when she asks for it. */
export function strengthenAccent(chosen: CustomAccent): CustomAccent {
  let candidate = normalizedCustomAccent(chosen)
  while (fillContrast(candidate, 'light') < FILL_CONTRAST && candidate.l > CUSTOM_ACCENT_LIMITS.l.min) {
    candidate = normalizedCustomAccent({ ...candidate, l: candidate.l - 0.01, c: chosen.c })
  }
  return candidate
}

export function customAccentHex({ l, c, h }: OklchValue): string {
  return oklchToHex(l, c, h)
}

/** A typed `#rrggbb` colour as her accent, kept inside the limits. */
export function hexToCustomAccent(hex: string): CustomAccent | null {
  const color = hexToOklch(hex.trim())
  return color ? normalizedCustomAccent(color) : null
}

const css = ({ l, c, h }: OklchValue) => `oklch(${round(l)} ${round(c)} ${round(h, 2)})`

/** The inputs the static `html.accent-custom` rules read, for both modes at once. */
export function customAccentVariables(chosen: OklchValue): Record<string, string> {
  const paint = customAccentPaint(chosen)
  return {
    '--custom-h': String(round(chosen.h, 2)),
    '--custom-light-primary': css(paint.light.primary),
    '--custom-light-ink': paint.light.ink === 'light' ? 'oklch(0.985 0 0)' : 'oklch(0.145 0 0)',
    '--custom-dark-primary': css(paint.dark.primary),
    '--custom-dark-ink': 'oklch(0.145 0 0)',
  }
}
