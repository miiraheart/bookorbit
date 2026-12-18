import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import BookCoverImage from '../BookCoverImage.vue'

describe('BookCoverImage', () => {
  it('shows the generated placeholder in the same frame when the cover cannot be loaded, never a broken image', async () => {
    const wrapper = mount(BookCoverImage, { props: { bookId: 42, alt: 'Dune', class: 'h-12 w-8' } })
    expect(wrapper.find('img').attributes('src')).toContain('/api/v1/books/42/thumbnail')

    await wrapper.get('img').trigger('error')

    expect(wrapper.find('img').exists()).toBe(false)
    const placeholder = wrapper.findComponent({ name: 'BookCoverPlaceholder' })
    expect(placeholder.exists()).toBe(true)
    expect(placeholder.props('title')).toBe('Dune')
    expect(wrapper.classes()).toEqual(expect.arrayContaining(['h-12', 'w-8']))
  })

  it('keeps a cover shape when the caller sets only a height, as the table hover preview does', async () => {
    const wrapper = mount(BookCoverImage, { props: { bookId: 42, type: 'cover', class: 'h-[240px] w-auto' } })

    await wrapper.get('img').trigger('error')

    expect(wrapper.classes()).toEqual(expect.arrayContaining(['aspect-[2/3]', 'h-[240px]', 'w-auto']))
  })

  it('tries again when the book or its cover version changes', async () => {
    const wrapper = mount(BookCoverImage, { props: { bookId: 42, version: 1 } })
    await wrapper.get('img').trigger('error')
    expect(wrapper.find('img').exists()).toBe(false)

    await wrapper.setProps({ version: 2 })

    expect(wrapper.find('img').exists()).toBe(true)
  })
})
