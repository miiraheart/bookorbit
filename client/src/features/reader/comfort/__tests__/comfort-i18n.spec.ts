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
    expect(strings.filter((text) => /colour|\bgrey\b|centre|behaviour|favourite/i.test(text))).toEqual([])
  })
})
