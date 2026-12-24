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
    ['features/reader/comfort/components/HighlightColorPicker.vue', 3],
    ['features/reader/media-overlay/components/MediaOverlayMiniPlayer.vue', 9],
  ])('uses it on the small controls of %s', (path, atLeast) => {
    expect((source(path).match(/\bhit-target\b/g) ?? []).length).toBeGreaterThanOrEqual(atLeast)
  })

  // A 32 px control grows 6 px on each side, so two neighbours need 12 px between them (gap-3) for
  // their boxes not to overlap: in an overlap the later one takes the tap meant for the earlier one.
  it.each([
    ['features/reader/comfort/components/HighlightColorPicker.vue', 'role="group"'],
    ['features/reader/media-overlay/components/MediaOverlayMiniPlayer.vue', 'role="group"'],
    ['features/reader/media-overlay/components/MediaOverlayMiniPlayer.vue', 'px-3 py-2.5'],
  ])('leaves room between neighbouring targets in %s (%s)', (path, marker) => {
    const file = source(path)
    const at = file.indexOf(marker)
    const tag = file.slice(file.lastIndexOf('<', at), file.indexOf('>', at))
    const gaps = [...tag.matchAll(/(?:^|\s)(?:max-sm:)?gap-(\d+)/g)].map((m) => Number(m[1]))
    expect(gaps.length).toBeGreaterThan(0)
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(3)
  })

  it.each([
    'features/reader/comfort/components/ComfortToggleRow.vue',
    'features/reader/epub/components/ReaderSettingsPanel.vue',
    'features/reader/cbz/components/CbzSettingsPanel.vue',
  ])('gives every switch of the reader settings in %s the 44 px tap area', (path) => {
    const switches = source(path).match(/<ToggleSwitch\b[^>]*>/g) ?? []
    expect(switches.length).toBeGreaterThan(0)
    for (const tag of switches) expect(tag).toContain('tap-target')
  })

  it('does not clip the tappable box of the custom highlight colour', () => {
    const picker = source('features/reader/comfort/components/HighlightColorPicker.vue')
    const label = picker.slice(picker.indexOf('<label'), picker.indexOf('>', picker.indexOf('<label')))
    expect(label).toContain('hit-target')
    expect(label).not.toContain('overflow-hidden')
  })
})
