import { describe, expect, it } from 'vitest'
import { ACCENT_IDS } from '@bookorbit/types'
import { ACCENT_HUE, ACCENT_PRIMARY } from './theme-accent-meta'
import { contrastRatio } from './color-contrast'
import { oklchToHex } from './css-color'
import {
  ACCENT_INK,
  ACCENT_PAGE_GROUNDS,
  darkAccentOf,
  customAccentHex,
  customAccentPaint,
  fillContrast,
  hexToCustomAccent,
  inSrgbGamut,
  maxSrgbChroma,
  normalizedCustomAccent,
  strengthenAccent,
} from './custom-accent'

const hex = (color: { l: number; c: number; h: number }) => oklchToHex(color.l, color.c, color.h)

describe('a reader’s own accent colour', () => {
  it('keeps text on the accent at 4.5:1 in light and dark mode, for every hue, intensity and brightness', () => {
    const failures: string[] = []
    for (let h = 0; h < 360; h += 15)
      for (const c of [0, 0.03, 0.08, 0.12, 0.16, 0.22, 0.3, 0.37])
        for (let l = 0.3; l <= 0.9001; l += 0.05) {
          const paint = customAccentPaint({ h, c, l })
          for (const mode of ['light', 'dark'] as const) {
            const { primary, ink } = paint[mode]
            const ratio = contrastRatio(hex(primary), ACCENT_INK[ink])
            if (ratio < 4.5) failures.push(`${mode} ${h}/${c}/${l.toFixed(2)} ink ${ratio.toFixed(2)}`)
          }
        }
    expect(failures).toEqual([])
  })

  it('derives the dark-mode colour the way the presets do', () => {
    const misses: string[] = []
    for (const id of ACCENT_IDS) {
      if (id === 'white' || id === 'grey') continue
      const [lightL, lightC, darkL] = ACCENT_PRIMARY[id]
      const derived = darkAccentOf({ h: ACCENT_HUE[id], c: lightC, l: lightL })
      if (Math.abs(derived.l - Math.max(darkL, 0.6)) > 0.04) misses.push(`${id}: ${derived.l.toFixed(3)} vs ${darkL}`)
    }
    expect(misses).toEqual([])
  })

  it('moves the brightness only when no text colour can be read on it, and says so', () => {
    const readable = customAccentPaint({ h: 250, c: 0.18, l: 0.45 })
    expect(readable.adjusted).toBe(false)
    expect(readable.light.primary.l).toBeCloseTo(0.45, 5)
    // A mid grey is the band where neither near-white nor near-black text reaches 4.5:1.
    const midGrey = customAccentPaint({ h: 0, c: 0, l: 0.565 })
    expect(midGrey.adjusted).toBe(true)
    expect(Math.abs(midGrey.light.primary.l - 0.565)).toBeLessThan(0.03)
  })

  it('keeps the intensity she chose when the hue or the brightness move and come back', () => {
    const teal = normalizedCustomAccent({ h: 180, c: 0.18, l: 0.52 })
    expect(teal.c).toBe(0.18)
    const moved = normalizedCustomAccent({ ...normalizedCustomAccent({ ...teal, h: 300 }), h: 180 })
    expect(moved).toEqual(teal)
    const brightened = normalizedCustomAccent({ ...normalizedCustomAccent({ ...teal, l: 0.9 }), l: 0.52 })
    expect(brightened).toEqual(teal)
    expect(normalizedCustomAccent({ h: 180, c: 0.5, l: 0.52 }).c).toBe(0.37)
  })

  it('paints a colour beyond what sRGB holds as the presets paint theirs, and greys only what a screen shows grey', () => {
    expect(inSrgbGamut({ h: 180, c: 0.18, l: 0.52 })).toBe(false)
    // The brightness may still move a step so its text reads; the intensity and the hue stay as chosen.
    expect(customAccentPaint({ h: 180, c: 0.18, l: 0.52 }).light.primary).toMatchObject({ h: 180, c: 0.18 })
    expect(customAccentPaint({ h: 180, c: 0.18, l: 0.52 }).neutral).toBe(false)
    expect(customAccentPaint({ h: 180, c: 0.37, l: 0.9 }).neutral).toBe(maxSrgbChroma(0.9, 180) < 0.03)
  })

  it('reads a typed colour back as the same colour', () => {
    for (const typed of ['#1f6f8b', '#c2410c', '#7c3aed', '#0f766e', '#be185d']) {
      expect(customAccentHex(hexToCustomAccent(typed)!)).toBe(typed)
    }
    expect(hexToCustomAccent('not a colour')).toBeNull()
  })

  it('warns about a faint fill rather than changing it, and makes it stronger only when asked', () => {
    const lemon = { h: 105, c: 0.15, l: 0.88 }
    expect(fillContrast(lemon, 'light')).toBeLessThan(3)
    const stronger = strengthenAccent(lemon)
    expect(stronger.h).toBe(105)
    expect(fillContrast(stronger, 'light')).toBeGreaterThanOrEqual(3)
    const strongerPaint = customAccentPaint(stronger).light
    expect(contrastRatio(hex(strongerPaint.primary), ACCENT_INK[strongerPaint.ink])).toBeGreaterThanOrEqual(4.5)
    expect(fillContrast({ h: 250, c: 0.18, l: 0.45 }, 'light')).toBeGreaterThanOrEqual(3)
  })

  it('checks the fill against the lightest and darkest page each mode can show', () => {
    expect(ACCENT_PAGE_GROUNDS.light.length).toBeGreaterThanOrEqual(2)
    expect(ACCENT_PAGE_GROUNDS.dark.length).toBeGreaterThanOrEqual(2)
  })
})
