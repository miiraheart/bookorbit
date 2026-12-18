import { describe, expect, it } from 'vitest'
import { COMFORT_FONTS } from '@bookorbit/types'
import { comfortFontFaceCssFor } from '../comfort-fonts'

describe('easy-reading font coverage', () => {
  it('lets OpenDyslexic draw the Latin Extended letters its files carry (Ÿ, Polish, Romanian, Czech)', () => {
    const font = COMFORT_FONTS.find((candidate) => candidate.id === 'opendyslexic')!
    const css = comfortFontFaceCssFor(font.stack)

    for (const file of font.files) expect(file.unicodeRange).toContain('U+0100-02BA')
    expect(css).toContain('U+0100-02BA')
  })
})
