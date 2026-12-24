import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { i18n } from '@/i18n'
import SeriesLeadBookPanel from './SeriesLeadBookPanel.vue'

const book = {
  id: 1,
  title: 'The Eye of the World',
  seriesIndex: '1',
  seriesUnit: null,
  seriesVolumeIndex: null,
  publishedYear: 1990,
  language: 'en',
  rating: null,
  genres: [],
  description: 'The Wheel of Time turns.',
}

describe('SeriesLeadBookPanel', () => {
  it('folds the synopsis again on every new load, also while the one before is still running', async () => {
    const wrapper = mount(SeriesLeadBookPanel, { props: { book, loadId: 1, loading: true, error: null }, global: { plugins: [i18n] } })
    await wrapper.get('button').trigger('click')
    expect(wrapper.get('.description-content').classes()).not.toContain('line-clamp-3')

    await wrapper.setProps({ loadId: 2 })
    expect(wrapper.get('.description-content').classes()).toContain('line-clamp-3')
  })
})
