import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, nextTick, type WritableComputedRef } from 'vue'
import { mount } from '@vue/test-utils'
import type { Locale } from '@bookorbit/types'
import { i18n } from '@/i18n'
import { useComfortI18n } from '../i18n'
import { EN } from '../i18n/en'

const locale = i18n.global.locale as WritableComputedRef<Locale>

describe('reader comfort wording', () => {
  afterEach(() => {
    locale.value = 'en' as Locale
  })

  it('follows a language switch made after the first screen that used it has closed', async () => {
    const first = mount(
      defineComponent({
        setup() {
          useComfortI18n()
          return () => null
        },
      }),
    )
    first.unmount()

    locale.value = 'fr' as Locale
    await nextTick()
    expect(i18n.global.t('readerComfort.readAlong.unitSentence')).toBe('Phrase')
  })

  it('writes the reading aids in US spelling, as the rest of the app does', () => {
    const strings: string[] = []
    const collect = (value: unknown) => {
      if (typeof value === 'string') strings.push(value)
      else if (value && typeof value === 'object') Object.values(value).forEach(collect)
    }
    collect(EN)
    const british =
      /colour|\bgrey|centr(?:e|ed|es|ing)\b|(?:favo|behavio|neighbo|hono|labo)ur|isation\b|\b(?:custom|personal|minim|maxim|organ|recogn|optim|summar|synchron|priorit|real|normal|initial|apolog|emphas)is(?:e|ed|es|ing)\b|analys(?:e|ed|ing)\b|licence|\b(?:cancel|label|travel|model|level|signal)l(?:ed|ing)\b|(?:dialog|catalog|analog)ue\b|\b(?:metre|litre|programme|whilst|amongst)\b/i
    expect(strings.filter((text) => british.test(text))).toEqual([])
    expect(['Soft grey', 'colour', 'centred', 'customise', 'cancelled', 'catalogue'].filter((word) => !british.test(word))).toEqual([])
    expect(british.test('Otherwise, a rise, a promise, analysis, a color')).toBe(false)
  })
})
