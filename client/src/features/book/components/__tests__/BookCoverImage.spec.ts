import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import BookCoverImage from '../BookCoverImage.vue'

describe('BookCoverImage', () => {
  it('shows the generated placeholder in the same frame when the cover cannot be loaded, never a broken image', async () => {
    const wrapper = mount(BookCoverImage, { props: { bookId: 6669, alt: 'The Great Hunt', class: 'h-12 w-8' } })
    expect(wrapper.find('img').attributes('src')).toContain('/api/v1/books/6669/thumbnail')

    await wrapper.get('img').trigger('error')

    expect(wrapper.find('img').exists()).toBe(false)
    const placeholder = wrapper.findComponent({ name: 'BookCoverPlaceholder' })
    expect(placeholder.exists()).toBe(true)
    expect(placeholder.props('title')).toBe('The Great Hunt')
    expect(wrapper.classes()).toEqual(expect.arrayContaining(['h-12', 'w-8']))
  })

  it('tries again when the book or its cover version changes', async () => {
    const wrapper = mount(BookCoverImage, { props: { bookId: 6669, version: 1 } })
    await wrapper.get('img').trigger('error')
    expect(wrapper.find('img').exists()).toBe(false)

    await wrapper.setProps({ version: 2 })

    expect(wrapper.find('img').exists()).toBe(true)
  })
})
