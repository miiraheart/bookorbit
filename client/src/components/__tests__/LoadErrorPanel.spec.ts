import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import LoadErrorPanel from '../LoadErrorPanel.vue'

describe('LoadErrorPanel', () => {
  it('shows the message and asks for a retry', async () => {
    const wrapper = mount(LoadErrorPanel, { props: { message: 'Could not load this shelf' } })

    expect(wrapper.attributes('role')).toBe('alert')
    expect(wrapper.text()).toContain('Could not load this shelf')
    await wrapper.get('button').trigger('click')
    expect(wrapper.emitted('retry')).toHaveLength(1)
  })

  it('holds the button while a retry runs, with its spinner inside the button', () => {
    const wrapper = mount(LoadErrorPanel, { props: { message: 'Could not load this shelf', busy: true } })
    const button = wrapper.get('button')

    expect(button.attributes('disabled')).toBeDefined()
    expect(button.find('.animate-spin').exists()).toBe(true)
  })

  it('shows no spinner when idle', () => {
    const wrapper = mount(LoadErrorPanel, { props: { message: 'Could not load this shelf' } })

    expect(wrapper.find('.animate-spin').exists()).toBe(false)
    expect(wrapper.get('button').attributes('disabled')).toBeUndefined()
  })
})
