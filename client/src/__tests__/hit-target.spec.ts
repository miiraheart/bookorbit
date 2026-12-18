import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(join(__dirname, '..', path), 'utf8')

describe('tap targets of at least 44 px', () => {
  it('defines one utility that grows the tappable box to 44 px without changing the drawn control', () => {
    const css = source('assets/main.css')
    const rule = css.slice(css.indexOf('@utility hit-target'))
    expect(rule).toMatch(/max\(100%,\s*44px\)/)
    expect(rule).toMatch(/content:\s*''/)
  })

  it.each([
    ['components/ui/ToggleSwitch.vue', 1],
    ['features/reader/comfort/components/HighlightColorPicker.vue', 2],
    ['features/reader/media-overlay/components/MediaOverlayMiniPlayer.vue', 9],
  ])('uses it on the small controls of %s', (path, atLeast) => {
    expect((source(path).match(/\bhit-target\b/g) ?? []).length).toBeGreaterThanOrEqual(atLeast)
  })

  it('does not clip the tappable box of the custom highlight colour', () => {
    const picker = source('features/reader/comfort/components/HighlightColorPicker.vue')
    const label = picker.slice(picker.indexOf('<label'), picker.indexOf('>', picker.indexOf('<label')))
    expect(label).toContain('hit-target')
    expect(label).not.toContain('overflow-hidden')
  })
})
