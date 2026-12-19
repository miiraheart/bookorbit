import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import CoverCandidateImage from '../CoverCandidateImage.vue'

describe('CoverCandidateImage', () => {
  it('shows the picture exactly as given, with the caller sizing and listening to it', async () => {
    const onError = vi.fn<(event: Event) => void>()
    const wrapper = mount(CoverCandidateImage, {
      props: { src: 'https://example.test/candidate.jpg', alt: 'New cover' },
      attrs: { class: 'size-full object-contain', loading: 'lazy', onError },
    })

    const img = wrapper.get('img')
    expect(img.attributes('src')).toBe('https://example.test/candidate.jpg')
    expect(img.attributes('alt')).toBe('New cover')
    expect(img.classes()).toContain('object-contain')
    expect(img.attributes('loading')).toBe('lazy')
    await img.trigger('error')
    expect(onError).toHaveBeenCalledOnce()
  })

  it('is decorative unless told otherwise', () => {
    expect(
      mount(CoverCandidateImage, { props: { src: '/x.jpg' } })
        .get('img')
        .attributes('alt'),
    ).toBe('')
  })
})
