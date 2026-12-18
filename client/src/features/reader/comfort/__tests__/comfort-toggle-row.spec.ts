import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import ComfortToggleRow from '../components/ComfortToggleRow.vue'

describe('comfort switch rows', () => {
  it('switches when the wording is tapped, not only the small switch, and names the switch by it', async () => {
    const wrapper = mount(ComfortToggleRow, {
      props: { modelValue: false, label: 'Paragraph focus', hint: 'Dims the other paragraphs' },
      attachTo: document.body,
    })
    await wrapper.get('[data-testid="comfort-toggle-row"] span span').trigger('click')
    expect(wrapper.emitted('update:modelValue')).toEqual([[true]])

    const toggle = wrapper.get('[role="switch"]')
    expect(document.getElementById(toggle.attributes('aria-labelledby')!)!.textContent).toBe('Paragraph focus')
    expect(wrapper.get('[data-testid="comfort-toggle-row"]').classes()).toContain('min-h-11')

    await toggle.trigger('click')
    expect(wrapper.emitted('update:modelValue')).toHaveLength(2)
    wrapper.unmount()
  })
})
