import { mount, type VueWrapper } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { COMFORT_FONTS, EPUB_COMFORT_DEFAULTS } from '@bookorbit/types'
import ComfortAidsSettings from '../components/ComfortAidsSettings.vue'
import ReadAlongSettings from '../components/ReadAlongSettings.vue'

const look = { fontFamily: null, letterSpacing: null, wordSpacing: null }
const fontButtons = (wrapper: VueWrapper) => wrapper.findAll('button').filter((button) => COMFORT_FONTS.some((font) => font.label === button.text()))

describe('easy-reading fonts and read-along speed are shown where they belong', () => {
  it('shows the easy-reading font buttons by default', () => {
    const wrapper = mount(ComfortAidsSettings, { props: { comfort: { ...EPUB_COMFORT_DEFAULTS }, look } })

    expect(wrapper.text()).toContain('Easy-reading fonts')
    expect(fontButtons(wrapper)).toHaveLength(COMFORT_FONTS.length)
  })

  it('leaves them out on a page that lists the same fonts in its own font menu', () => {
    const wrapper = mount(ComfortAidsSettings, { props: { comfort: { ...EPUB_COMFORT_DEFAULTS }, look, showFonts: false } })

    expect(fontButtons(wrapper)).toHaveLength(0)
  })

  it('shows the read-along speed by default, and leaves it out where a player has its own', () => {
    const shown = mount(ReadAlongSettings, { props: { comfort: { ...EPUB_COMFORT_DEFAULTS } } })
    const hidden = mount(ReadAlongSettings, { props: { comfort: { ...EPUB_COMFORT_DEFAULTS }, showSpeed: false } })

    expect(shown.text()).toContain('Speed')
    expect(hidden.text()).not.toContain('Speed')
  })
})
