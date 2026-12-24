import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import CoverFill from '../CoverFill.vue'

describe('CoverFill', () => {
  it('renders a blurred backdrop behind the complete cover once it has loaded', async () => {
    const wrapper = mount(CoverFill, {
      props: {
        src: '/api/v1/books/42/cover?t=version',
        alt: 'A portrait cover',
        loading: 'eager',
      },
    })

    const cover = wrapper.get('img')
    expect(cover.attributes()).toMatchObject({ alt: 'A portrait cover', loading: 'eager' })
    expect(cover.classes()).toContain('object-contain')

    await cover.trigger('load')

    const images = wrapper.findAll('img')
    expect(images).toHaveLength(2)
    expect(images[0]?.attributes()).toMatchObject({ 'aria-hidden': 'true' })
    expect(images[0]?.classes()).toEqual(expect.arrayContaining(['object-cover', 'blur-xl']))
  })
})
