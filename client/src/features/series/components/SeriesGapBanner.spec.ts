import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import SeriesGapBanner from './SeriesGapBanner.vue'

describe('SeriesGapBanner', () => {
  it('keeps the bare numbers for a series without units', () => {
    const wrapper = mount(SeriesGapBanner, { props: { gaps: [13, 14] } })

    expect(wrapper.text()).toBe('Possible gaps: #13, #14')
  })

  it('keeps the bare numbers for a series of volumes alone', () => {
    const wrapper = mount(SeriesGapBanner, { props: { gaps: [5], chapterGaps: [], unitCounts: { volume: 9, chapter: 0, issue: 0 } } })

    expect(wrapper.text()).toBe('Possible gaps: #5')
  })

  it('names volume and chapter gaps by kind', () => {
    const wrapper = mount(SeriesGapBanner, { props: { gaps: [5], chapterGaps: [93], unitCounts: { volume: 9, chapter: 20, issue: 0 } } })

    expect(wrapper.text()).toBe('Possible gaps: Vol. 5, Ch. 93')
  })

  it('names issue gaps with a hash', () => {
    const wrapper = mount(SeriesGapBanner, { props: { gaps: [], chapterGaps: [13, 14], unitCounts: { volume: 2, chapter: 0, issue: 16 } } })

    expect(wrapper.text()).toBe('Possible gaps: #13, #14')
  })

  it('renders nothing without gaps', () => {
    const wrapper = mount(SeriesGapBanner, { props: { gaps: [], chapterGaps: [], unitCounts: { volume: 2, chapter: 3, issue: 0 } } })

    expect(wrapper.html()).toBe('<!--v-if-->')
  })
})

describe('SeriesGapBanner unnumbered books', () => {
  it('says how many books have no position and offers the list to an editor', async () => {
    const wrapper = mount(SeriesGapBanner, { props: { gaps: [], unnumberedCount: 3, canReview: true } })

    expect(wrapper.get('[data-testid="series-unnumbered"]').text()).toContain('3 books here have no position in the series')
    await wrapper.get('[data-testid="series-unnumbered-review"]').trigger('click')
    expect(wrapper.emitted('review')).toHaveLength(1)
  })

  it('hides the button from a reader who cannot edit', () => {
    const wrapper = mount(SeriesGapBanner, { props: { gaps: [5], unnumberedCount: 1, canReview: false } })

    expect(wrapper.text()).toContain('Possible gaps: #5')
    expect(wrapper.text()).toContain('1 book here has no position in the series')
    expect(wrapper.find('[data-testid="series-unnumbered-review"]').exists()).toBe(false)
  })
})
