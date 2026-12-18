import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import en from '@/locales/en.json'
import fr from '@/locales/fr.json'
import { EN } from '../comfort/i18n/en'
import { FR } from '../comfort/i18n/fr'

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

  it('names a preset in French with a sentence that agrees with any preset name', () => {
    for (const key of ['turnedOn', 'turnedOff'] as const) {
      expect(FR.presets[key]).not.toMatch(/^\{name\} (activé|désactivé)$/)
      expect(FR.presets[key]).toContain('{name}')
      expect(EN.presets[key]).toContain('{name}')
    }
  })
})
