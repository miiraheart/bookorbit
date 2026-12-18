import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import AuthorPortrait from '../AuthorPortrait.vue'

vi.mock('@/features/book/composables/useCoverVersions', () => ({
  useCoverVersions: () => ({ coverUrl: (id: number) => `/covers/${id}.jpg` }),
}))

const bare = { id: 0, name: 'Agatha Christie', imageUrl: 'https://img.example/a.jpg', coverBookId: null }

describe('AuthorPortrait', () => {
  it('draws a bare picture, named when asked', () => {
    const img = mount(AuthorPortrait, { props: { author: bare, alt: 'Agatha Christie portrait', coverFallback: false } }).get('img')
    expect(img.attributes('src')).toContain(encodeURIComponent('https://img.example/a.jpg'))
    expect(img.attributes('alt')).toBe('Agatha Christie portrait')
    expect(img.attributes('aria-hidden')).toBeUndefined()
  })

  it('stays decorative by default', () => {
    expect(
      mount(AuthorPortrait, { props: { author: bare } })
        .get('img')
        .attributes('aria-hidden'),
    ).toBe('true')
  })

  it('lets the caller draw the letters under the picture', async () => {
    const wrapper = mount(AuthorPortrait, {
      props: { author: { ...bare, imageUrl: null }, coverFallback: false },
      slots: { monogram: '<span data-testid="own-letters">AC</span>' },
    })
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.get('[data-testid="own-letters"]').text()).toBe('AC')
  })
})
