import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'

describe('reduced motion in the reader', () => {
  it('stops the switch from sliding or springing', () => {
    const wrapper = mount(ToggleSwitch, { props: { modelValue: true } })
    expect(wrapper.get('button').classes()).toContain('motion-reduce:transition-none')
    expect(wrapper.get('span').classes()).toContain('motion-reduce:transition-none')
  })

  it('turns off every reader transition when motion is reduced', () => {
    const source = readFileSync(join(__dirname, '..', 'ReaderView.vue'), 'utf8')
    const style = source.slice(source.indexOf('<style scoped>'))
    const names = [...source.matchAll(/<Transition name="([\w-]+)"/g)].map((match) => match[1]!)
    expect(names.length).toBeGreaterThan(0)
    const reduced = style.slice(style.indexOf('@media (prefers-reduced-motion: reduce)'))
    expect(reduced.startsWith('@media')).toBe(true)
    for (const name of names) {
      expect(reduced).toContain(`.${name}-enter-active`)
      expect(reduced).toContain(`.${name}-leave-active`)
    }
    expect(reduced).toContain('transition: none')
  })

  it('stops every pulse in the reader when motion is reduced', () => {
    const files = ['ReaderView.vue', 'epub/components/ReaderHeader.vue']
    const unguarded = files.flatMap((file) => {
      const source = readFileSync(join(__dirname, '..', file), 'utf8')
      return [...source.matchAll(/class="[^"]*animate-pulse[^"]*"|'animate-pulse[^']*'/g)]
        .filter((match) => !match[0].includes('motion-reduce:animate-none'))
        .map((match) => `${file}: ${match[0].slice(0, 60)}`)
    })
    expect(unguarded).toEqual([])
  })

  it('keeps every moving transition of the reading aids and the narration player still when motion is reduced', () => {
    const files = [
      '../comfort/components/ReaderThemeGrid.vue',
      '../comfort/components/HighlightColorPicker.vue',
      '../comfort/components/ComfortAidsSettings.vue',
      '../media-overlay/components/MediaOverlayMiniPlayer.vue',
    ]
    const offenders: string[] = []
    for (const file of files) {
      const source = readFileSync(join(__dirname, file), 'utf8')
      const moving = [...source.matchAll(/class="([^"]*\btransition(?:-all|-transform|-\[[^\]]*\])?(?![-\w])[^"]*)"/g)].map((match) => match[1]!)
      for (const classes of moving) if (!classes.includes('motion-reduce:transition-none')) offenders.push(`${file}: ${classes}`)
    }
    expect(offenders).toEqual([])
  })
})
