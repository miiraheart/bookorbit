import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import en from '@/locales/en.json'
import fr from '@/locales/fr.json'
import { EN } from '../comfort/i18n/en'
import { FR } from '../comfort/i18n/fr'
import { comfortPreset } from '../comfort/lib/presets'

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

  it('puts a no-break space, never a plain one, before a French colon, semicolon, question or exclamation mark', () => {
    const strings = (catalog: Catalog, prefix: string): [string, string][] =>
      Object.entries(catalog).flatMap(([key, value]) => (typeof value === 'string' ? [[prefix + key, value]] : strings(value, `${prefix}${key}.`)))
    const loose = [...strings(FR as unknown as Catalog, 'comfort.'), ...strings(fr.reader as Catalog, 'reader.')]
      .filter(([, value]) => / [:;?!]/.test(value))
      .map(([key]) => key)
    expect(loose).toEqual([])
  })

  it('says in each preset hint every value the preset sets, in both languages', () => {
    const dyslexia = comfortPreset('dyslexia', { fontSize: 16 })
    const adhd = comfortPreset('adhd', { fontSize: 16 })
    for (const words of [EN, FR]) {
      expect(words.presets.dyslexiaHint).toContain('OpenDyslexic')
      expect(words.presets.dyslexiaHint).toContain(String(dyslexia.look.fontSize))
      expect(words.presets.dyslexiaHint).toContain(String(dyslexia.comfort.maxLineChars))
      expect(words.presets.adhdHint).toContain('Atkinson Hyperlegible')
      expect(words.presets.adhdHint).toContain(String(adhd.comfort.maxLineChars))
    }
    expect(EN.presets.dyslexiaHint).toMatch(/taller lines/)
    expect(EN.presets.dyslexiaHint).toMatch(/no hyphens/)
    expect(EN.presets.adhdHint).toMatch(/taller lines/)
    expect(EN.presets.adhdHint).toMatch(/not justified/)
    expect(FR.presets.dyslexiaHint).toMatch(/sans césure/)
    expect(FR.presets.adhdHint).toMatch(/non justifié/)
  })

  it('names a preset in French with a sentence that agrees with any preset name', () => {
    expect(FR.presets.applied).not.toMatch(/^\{name\} appliqué$/)
    expect(FR.presets.applied).toContain('{name}')
    expect(EN.presets.applied).toContain('{name}')
  })
})
