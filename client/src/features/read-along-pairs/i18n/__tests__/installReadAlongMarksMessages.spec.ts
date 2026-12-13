import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, type WritableComputedRef } from 'vue'
import type { Locale } from '@bookorbit/types'

describe('installReadAlongMarksMessages', () => {
  it('still adds the French wording after a locale switch once the first component that installed it is gone', async () => {
    vi.resetModules()
    const { i18n } = await import('@/i18n')
    const { installReadAlongMarksMessages, READ_ALONG_MARKS_ROOT } = await import('../index')
    const locale = i18n.global.locale as WritableComputedRef<Locale>
    locale.value = 'en' as Locale

    const first = mount(defineComponent({ setup: () => (installReadAlongMarksMessages(), () => h('div')) }))
    first.unmount()

    locale.value = 'fr' as Locale
    await nextTick()

    expect(i18n.global.te(`${READ_ALONG_MARKS_ROOT}.unpairConfirm.title`, 'fr' as 'en')).toBe(true)
    expect(i18n.global.t(`${READ_ALONG_MARKS_ROOT}.unpairConfirm.title`, { count: 1 })).toContain('Supprimer')
    locale.value = 'en' as Locale
  })
})
