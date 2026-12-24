import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import en from '@/locales/en.json'
import fr from '@/locales/fr.json'
import { EN } from '../comfort/i18n/en'
import { FR } from '../comfort/i18n/fr'
import { activeSpacingPreset, comfortPreset } from '../comfort/lib/presets'

type Catalog = { [key: string]: string | Catalog }

function keys(catalog: Catalog, prefix = ''): string[] {
  return Object.entries(catalog).flatMap(([key, value]) => (typeof value === 'string' ? [prefix + key] : keys(value, `${prefix}${key}.`)))
}

const READER_SOURCES = ['ReaderView.vue', 'epub/components/ReaderHeader.vue', 'shared/composables/useReaderSettings.ts']

describe('reader wording', () => {
  it('has every reader message in French', () => {
    const french = new Set(keys(fr.reader as Catalog, 'reader.'))
    expect(keys(en.reader as Catalog, 'reader.').filter((key) => !french.has(key))).toEqual([])
  })

  it('shows no hard coded English toast, label or tooltip in the reader', () => {
    const literals = READER_SOURCES.flatMap((file) => {
      const source = readFileSync(join(__dirname, '..', file), 'utf8')
      return [
        ...source.matchAll(/toast\.\w+\(\s*['"`][A-Z]/g),
        ...source.matchAll(/\?\s*'[A-Z][a-z][^']*'\s*:\s*'[A-Z]/g),
        ...source.matchAll(/\saria-label="[A-Z][^"]*"/g),
        ...source.matchAll(/<TooltipContent>[A-Za-z]/g),
        ...source.matchAll(/\stitle="[A-Z][^"]*"/g),
        ...source.matchAll(/>\s*[A-Z][a-z]+ [^<{]*</g),
      ].map((match) => `${file}: ${match[0]}`)
    })
    expect(literals).toEqual([])
  })

  it('puts a no-break space, never a plain one, before a French colon, semicolon, question or exclamation mark and inside guillemets, and never none', () => {
    const strings = (catalog: Catalog, prefix: string): [string, string][] =>
      Object.entries(catalog).flatMap(([key, value]) => (typeof value === 'string' ? [[prefix + key, value]] : strings(value, `${prefix}${key}.`)))
    // A ratio such as 4,5:1 and a key shown in brackets, (?), take no space.
    const isLoose = (text: string) =>
      / [:;?!]/.test(text) ||
      /[^\s\u00a0\u202f(][;?!]/.test(text) ||
      /\S:/.test(text.replace(/[\u00a0\u202f]:|[\d}]:\d/g, '')) ||
      /«[^\u00a0\u202f]|[^\u00a0\u202f]»/.test(text)
    const loose = [...strings(FR as unknown as Catalog, 'comfort.'), ...strings(fr.reader as Catalog, 'reader.')]
      .filter(([, value]) => isLoose(value))
      .map(([key]) => key)
    expect(loose).toEqual([])
    expect(['Supprimer ?', 'Supprimer?', 'Ratio : 2', 'Ratio: 2', 'Taille:20 px', '«Livre»'].filter((text) => !isLoose(text))).toEqual([])
    expect(['Supprimer\u00a0?', 'Ratio\u00a0: 4,5:1', '{ratio}:1', 'Aide (?)', '«\u00a0Livre\u00a0»'].filter(isLoose)).toEqual([])
  })

  it('says in each preset hint every value the preset sets, in both languages', () => {
    const dyslexia = comfortPreset('dyslexia', { fontSize: 16 })
    const adhd = comfortPreset('adhd', { fontSize: 16 })
    const number = (value: number | null | undefined, decimal: string) => String(value).replace('.', decimal)
    const words = [
      {
        hints: EN.presets,
        decimal: '.',
        weight: 'regular weight, upright',
        paragraphs: 'space between paragraphs',
        spacing: `${EN.aids.spacingWide.toLowerCase()} letter and word spacing`,
        left: 'left aligned',
        hyphens: 'no hyphens',
        justify: 'not justified',
        focus: 'paragraph focus',
        bionic: 'bold word starts',
        characters: 'characters',
      },
      {
        hints: FR.presets,
        decimal: ',',
        weight: 'graisse normale, style droit',
        paragraphs: 'espace entre les paragraphes',
        spacing: `espacement ${FR.aids.spacingWide.toLowerCase()} des lettres et des mots`,
        left: 'aligné à gauche',
        hyphens: 'sans césure',
        justify: 'non justifié',
        focus: 'focus sur le paragraphe',
        bionic: 'début des mots en gras',
        characters: 'caractères',
      },
    ]
    // A value added to a preset has to be added here and to both hints.
    expect(Object.keys(dyslexia.look).sort()).toEqual([
      'fontFamily',
      'fontSize',
      'fontStyle',
      'fontWeight',
      'hyphenate',
      'justify',
      'letterSpacing',
      'lineHeight',
      'paragraphSpacing',
      'wordSpacing',
    ])
    expect(Object.keys(dyslexia.comfort).sort()).toEqual(['maxLineChars', 'plainAlignment'])
    expect(Object.keys(adhd.look).sort()).toEqual(['fontFamily', 'fontStyle', 'fontWeight', 'justify', 'lineHeight'])
    expect(Object.keys(adhd.comfort).sort()).toEqual(['bionicReading', 'lineFocus', 'maxLineChars'])
    expect(activeSpacingPreset({ letterSpacing: dyslexia.look.letterSpacing!, wordSpacing: dyslexia.look.wordSpacing! })).toBe('wide')
    expect(dyslexia.look).toMatchObject({ fontWeight: 400, fontStyle: 'normal', paragraphSpacing: 1, justify: false, hyphenate: false })
    expect(dyslexia.comfort.plainAlignment).toBe(true)
    expect(adhd.look).toMatchObject({ fontWeight: 400, fontStyle: 'normal', justify: false })
    expect(adhd.comfort).toMatchObject({ lineFocus: true, bionicReading: true })
    for (const { hints, decimal, weight, paragraphs, spacing, left, hyphens, justify, focus, bionic, characters } of words) {
      expect(hints.dyslexiaHint).toContain('OpenDyslexic')
      expect(hints.dyslexiaHint).toContain(weight)
      expect(hints.dyslexiaHint).toContain(`${dyslexia.look.fontSize}\u00a0px`)
      expect(hints.dyslexiaHint).toContain(number(dyslexia.look.lineHeight, decimal))
      expect(hints.dyslexiaHint).toContain(paragraphs)
      expect(hints.dyslexiaHint).toContain(spacing)
      expect(hints.dyslexiaHint).toContain(left)
      expect(hints.dyslexiaHint).toContain(hyphens)
      expect(hints.dyslexiaHint).toContain(`${dyslexia.comfort.maxLineChars} ${characters}`)
      expect(hints.adhdHint).toContain('Atkinson Hyperlegible')
      expect(hints.adhdHint).toContain(weight)
      expect(hints.adhdHint).toContain(number(adhd.look.lineHeight, decimal))
      expect(hints.adhdHint).toContain(justify)
      expect(hints.adhdHint).toContain(focus)
      expect(hints.adhdHint).toContain(bionic)
      expect(hints.adhdHint).toContain(`${adhd.comfort.maxLineChars} ${characters}`)
    }
  })

  it('names a preset in French with a sentence that agrees with any preset name', () => {
    expect(FR.presets.applied).not.toMatch(/^\{name\} appliqué$/)
    expect(FR.presets.applied).toContain('{name}')
    expect(EN.presets.applied).toContain('{name}')
  })
})
