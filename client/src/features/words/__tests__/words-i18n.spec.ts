import { describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick, type WritableComputedRef } from 'vue'
import type { Locale } from '@bookorbit/types'
import { mount } from '@vue/test-utils'
import { i18n, loadLocaleMessages } from '@/i18n'
import { useWordsI18n } from '../i18n'
import { FR } from '../i18n/fr'

describe('words wording', () => {
  it('follows a language change made after the first screen that used it has closed', async () => {
    const Probe = defineComponent({
      setup() {
        const { wt } = useWordsI18n()
        return () => h('span', wt('save'))
      },
    })
    mount(Probe, { global: { plugins: [i18n] } }).unmount()
    await loadLocaleMessages('fr')
    const locale = i18n.global.locale as WritableComputedRef<Locale>
    locale.value = 'fr'
    await nextTick()
    expect(i18n.global.t('vocab.save')).toBe(FR.save)
    locale.value = 'en'
  })
})
