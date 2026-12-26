import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ProviderIcon from '../ProviderIcon.vue'

const fallback = { fallback: '<span data-testid="mark">G</span>' }

describe('ProviderIcon', () => {
  it('shows the icon with the caller sizing it', () => {
    const wrapper = mount(ProviderIcon, { props: { src: '/icons/goodreads.svg', alt: 'Goodreads' }, attrs: { class: 'size-3.5' }, slots: fallback })
    const img = wrapper.get('img')
    expect(img.attributes('src')).toBe('/icons/goodreads.svg')
    expect(img.attributes('alt')).toBe('Goodreads')
    expect(img.classes()).toContain('size-3.5')
    expect(wrapper.find('[data-testid="mark"]').exists()).toBe(false)
  })

  it('shows the fallback when there is no icon', () => {
    const wrapper = mount(ProviderIcon, { props: { src: null }, slots: fallback })
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.get('[data-testid="mark"]').text()).toBe('G')
  })

  it('shows the fallback once the icon fails, and tries again for a new icon', async () => {
    const wrapper = mount(ProviderIcon, { props: { src: '/gone.svg' }, slots: fallback })
    await wrapper.get('img').trigger('error')
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.find('[data-testid="mark"]').exists()).toBe(true)
    await wrapper.setProps({ src: '/other.svg' })
    expect(wrapper.get('img').attributes('src')).toBe('/other.svg')
  })

  it('names the provider on the fallback when the icon carried a name', () => {
    const wrapper = mount(ProviderIcon, { props: { src: null, alt: 'Goodreads' }, slots: fallback })
    const named = wrapper.get('[role="img"]')
    expect(named.attributes('aria-label')).toBe('Goodreads')
    expect(named.find('[data-testid="mark"]').exists()).toBe(true)
  })
})
