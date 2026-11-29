import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import PublicRatingsLine, { type PublicRatingEntry } from '../PublicRatingsLine.vue'

const hardcover: PublicRatingEntry = { key: 'hardcover', label: 'Hardcover', url: null, rating: 4, ratingCount: 39, tooltip: 'Hardcover 4 / 5' }
const goodreads: PublicRatingEntry = {
  key: 'goodreads',
  label: 'Goodreads',
  url: 'https://www.goodreads.com/book/show/1',
  rating: 4.06,
  ratingCount: 53000,
  tooltip: 'Goodreads 4.1 / 5',
}

describe('PublicRatingsLine', () => {
  it('lists each provider with one decimal and a compact vote count, most voted first', () => {
    const wrapper = mount(PublicRatingsLine, { props: { ratings: [hardcover, goodreads] } })

    const items = wrapper.findAll('[data-test="public-rating"]').map((item) => item.findAll('span').map((part) => part.text()))
    expect(items).toEqual([
      ['Goodreads', '4.1', '(53K)'],
      ['Hardcover', '4.0', '(39)'],
    ])
    expect(wrapper.text()).toContain('Public ratings')
  })

  it('links a provider only when its page is known', () => {
    const wrapper = mount(PublicRatingsLine, { props: { ratings: [hardcover, goodreads] } })

    const links = wrapper.findAll('a[data-test="public-rating"]')
    expect(links).toHaveLength(1)
    expect(links[0]!.attributes('href')).toBe(goodreads.url)
    expect(links[0]!.attributes('target')).toBe('_blank')
  })

  it('renders nothing without a usable rating', () => {
    const wrapper = mount(PublicRatingsLine, { props: { ratings: [{ ...hardcover, rating: 0, ratingCount: 0 }] } })

    expect(wrapper.find('[data-test="public-ratings"]').exists()).toBe(false)
  })
})
