import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useThemeStore } from '@/stores/theme'
import { customAccentHex, fillContrast } from '@/lib/custom-accent'
import AccentPicker from '../AccentPicker.vue'
import CustomAccentEditor from '../CustomAccentEditor.vue'

function slider(wrapper: ReturnType<typeof mount>, name: string) {
  return wrapper.get(`input[type="range"][data-accent-control="${name}"]`)
}

describe('custom accent', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  it('offers her own colour after the presets, marked like them when chosen', async () => {
    const store = useThemeStore()
    const wrapper = mount(AccentPicker, { props: { editable: true } })
    const custom = wrapper.get('[data-accent-custom]')
    expect(custom.attributes('aria-pressed')).toBe('false')
    await custom.trigger('click')
    expect(store.accent).toBe('custom')
    expect(wrapper.get('[data-accent-custom]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.find('[data-custom-accent-editor]').exists()).toBe(true)
  })

  it('chooses her colour without the editor where it cannot be kept (the sign-in pages)', async () => {
    const wrapper = mount(AccentPicker)
    await wrapper.get('[data-accent-custom]').trigger('click')
    expect(useThemeStore().accent).toBe('custom')
    expect(wrapper.find('[data-custom-accent-editor]').exists()).toBe(false)
  })

  it('changes the colour live from the hue, intensity and brightness sliders', async () => {
    const store = useThemeStore()
    const wrapper = mount(CustomAccentEditor)
    await slider(wrapper, 'hue').setValue('300')
    await slider(wrapper, 'brightness').setValue('0.45')
    expect(store.accent).toBe('custom')
    expect(store.customAccent.h).toBe(300)
    expect(store.customAccent.l).toBe(0.45)
    const intensity = slider(wrapper, 'intensity')
    expect(Number(intensity.attributes('max'))).toBeLessThanOrEqual(0.37)
    await intensity.setValue(intensity.attributes('max')!)
    expect(store.customAccent.c).toBeGreaterThan(0.1)
  })

  it('takes a typed colour and shows the colour it keeps', async () => {
    const store = useThemeStore()
    const wrapper = mount(CustomAccentEditor)
    const hex = wrapper.get('input[data-accent-control="hex"]')
    await hex.setValue('#7c3aed')
    await hex.trigger('change')
    expect(store.accent).toBe('custom')
    expect(customAccentHex(store.customAccent)).toBe('#7c3aed')
    await hex.setValue('purple')
    await hex.trigger('change')
    expect(wrapper.get('[data-accent-hex-error]').text()).not.toBe('')
    expect(customAccentHex(store.customAccent)).toBe('#7c3aed')
  })

  it('warns about a faint colour on light pages and makes it stronger only when asked', async () => {
    const store = useThemeStore()
    store.setCustomAccent({ h: 105, c: 0.15, l: 0.88 })
    const wrapper = mount(CustomAccentEditor)
    const warning = wrapper.get('[data-accent-faint]')
    expect(warning.attributes('role')).toBe('status')
    expect(store.customAccent.l).toBe(0.88)
    await warning.get('button').trigger('click')
    expect(fillContrast(store.customAccent, 'light')).toBeGreaterThanOrEqual(3)
    expect(wrapper.find('[data-accent-faint]').exists()).toBe(false)
  })

  it('says when the brightness was moved so text on it stays readable', () => {
    useThemeStore().setCustomAccent({ h: 0, c: 0, l: 0.565 })
    expect(mount(CustomAccentEditor).find('[data-accent-adjusted]').exists()).toBe(true)
    useThemeStore().setCustomAccent({ h: 250, c: 0.18, l: 0.45 })
    expect(mount(CustomAccentEditor).find('[data-accent-adjusted]').exists()).toBe(false)
  })
})
