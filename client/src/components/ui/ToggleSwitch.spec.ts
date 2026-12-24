import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ToggleSwitch from './ToggleSwitch.vue'

describe('ToggleSwitch', () => {
  it('keeps the thumb contained at logical track positions', async () => {
    const wrapper = mount(ToggleSwitch, { props: { modelValue: false } })
    const control = wrapper.get('[role="switch"]')
    const track = control.get('[data-switch-track]')
    const thumb = track.get('span')

    expect(track.classes()).toContain('overflow-hidden')
    expect(thumb.classes()).toEqual(expect.arrayContaining(['absolute', 'start-0']))
    expect(control.attributes('aria-checked')).toBe('false')

    await wrapper.setProps({ modelValue: true })

    expect(thumb.classes()).toContain('start-4')
    expect(thumb.classes()).not.toContain('start-0')
    expect(control.attributes('aria-checked')).toBe('true')
  })

  it('emits the next checked state when clicked', async () => {
    const wrapper = mount(ToggleSwitch, { props: { modelValue: false } })

    await wrapper.get('[role="switch"]').trigger('click')

    expect(wrapper.emitted('update:modelValue')).toEqual([[true]])
  })

  it('takes a tap anywhere in a 44 px square around it where the layout asks for it, at the same drawn size', () => {
    const control = mount(ToggleSwitch, { props: { modelValue: false, tapTarget: true } }).get('[role="switch"]')
    expect(control.classes()).toEqual(expect.arrayContaining(['h-5', 'w-9', 'hit-target']))
    expect(control.classes()).not.toContain('overflow-hidden')
  })

  it('keeps its drawn size as its tap area by default, so a close neighbour keeps its taps', () => {
    const control = mount(ToggleSwitch, { props: { modelValue: false } }).get('[role="switch"]')
    expect(control.classes()).toContain('relative')
    expect(control.classes()).not.toContain('hit-target')
  })

  it('draws the off state as an outlined track with a visible thumb, and the on state filled', async () => {
    const wrapper = mount(ToggleSwitch, { props: { modelValue: false } })
    const track = wrapper.get('[data-switch-track]')
    expect(track.classes()).toEqual(expect.arrayContaining(['border-muted-foreground', 'bg-background']))
    expect(track.get('span').classes()).toContain('bg-muted-foreground')
    await wrapper.setProps({ modelValue: true })
    expect(track.classes()).toEqual(expect.arrayContaining(['border-transparent', 'bg-primary']))
    expect(track.get('span').classes()).toContain('bg-background')
  })
})
