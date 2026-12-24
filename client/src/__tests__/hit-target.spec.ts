import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'vue/compiler-sfc'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(join(__dirname, '..', path), 'utf8')

interface TemplateNode {
  type: number
  tag?: string
  props?: { type: number; name: string; value?: { content: string } }[]
  children?: TemplateNode[]
  loc: { source: string }
}

const ELEMENT = 1
const ATTRIBUTE = 6

/** Every element of a component's template with the element it sits in. */
function elements(path: string): { node: TemplateNode; parent?: TemplateNode }[] {
  const found: { node: TemplateNode; parent?: TemplateNode }[] = []
  function walk(node: TemplateNode, parent?: TemplateNode) {
    if (node.type === ELEMENT) found.push({ node, parent })
    for (const child of node.children ?? []) walk(child, node.type === ELEMENT ? node : parent)
  }
  walk(parse(source(path)).descriptor.template!.ast as unknown as TemplateNode)
  return found
}

function classes(node?: TemplateNode): string[] {
  const attribute = node?.props?.find((prop) => prop.type === ATTRIBUTE && prop.name === 'class')
  return attribute?.value?.content.split(/\s+/) ?? []
}

const openTag = (node: TemplateNode) => node.loc.source.slice(0, node.loc.source.indexOf('>'))

describe('tap targets of at least 44 px', () => {
  it('defines one utility that grows the tappable box to 44 px without changing the drawn control', () => {
    const css = source('assets/main.css')
    const start = css.indexOf('@utility hit-target')
    expect(start).toBeGreaterThanOrEqual(0)
    const rule = css.slice(start, css.indexOf('\n}', start))
    expect(rule).toMatch(/content:\s*''/)
    expect(rule).toMatch(/position:\s*absolute/)
    expect(rule).toMatch(/width:\s*max\(100%,\s*44px\)/)
    expect(rule).toMatch(/height:\s*max\(100%,\s*44px\)/)
  })

  it.each([
    ['components/ui/ToggleSwitch.vue', 1],
    ['features/reader/comfort/components/HighlightColorPicker.vue', 3],
    ['features/reader/media-overlay/components/MediaOverlayMiniPlayer.vue', 9],
  ])('uses it on the small controls of %s', (path, atLeast) => {
    expect((source(path).match(/\bhit-target\b/g) ?? []).length).toBeGreaterThanOrEqual(atLeast)
  })

  // In an overlap the later control takes the tap meant for the earlier one. A 32 px swatch grows 6 px on
  // each side, so two neighbours need 12 px between them (gap-3); a 28 px player button grows 8 px: gap-4.
  it.each([
    ['features/reader/comfort/components/HighlightColorPicker.vue', 'role="group"', 3],
    ['features/reader/media-overlay/components/MediaOverlayMiniPlayer.vue', 'role="group"', 4],
    ['features/reader/media-overlay/components/MediaOverlayMiniPlayer.vue', 'px-3 py-2.5', 4],
  ])('leaves room between neighbouring targets in %s (%s)', (path, marker, gap) => {
    const tag = elements(path).find(({ node }) => openTag(node).includes(marker))
    const gaps = classes(tag?.node).filter((name) => /(^|:)gap/.test(name))
    expect(gaps.length).toBeGreaterThan(0)
    // Every gap class counts, whatever its breakpoint or axis; one without a plain step is NaN and fails.
    const steps = gaps.map((name) => Number(/(?:^|:)gap(?:-[xy])?-(\d+(?:\.\d+)?)$/.exec(name)?.[1]))
    expect(steps.filter((step) => !(step >= gap))).toEqual([])
  })

  it.each([
    'features/reader/comfort/components/ComfortToggleRow.vue',
    'features/reader/epub/components/ReaderSettingsPanel.vue',
    'features/reader/cbz/components/CbzSettingsPanel.vue',
  ])('gives every switch of the reader settings in %s the 44 px tap area, in a row tall enough to hold it', (path) => {
    const switches = elements(path).filter(({ node }) => node.tag === 'ToggleSwitch')
    expect(switches.length).toBeGreaterThan(0)
    for (const { node, parent } of switches) {
      expect(openTag(node)).toContain('tap-target')
      const row = classes(parent)
      expect(row).toEqual(expect.arrayContaining(['flex', 'items-center', 'min-h-11']))
      expect(row.filter((name) => /:(?:items-|min-h-|max-h-|h-)/.test(name))).toEqual([])
    }
  })

  it('does not clip the tappable box of the custom highlight colour', () => {
    const picker = source('features/reader/comfort/components/HighlightColorPicker.vue')
    const label = picker.slice(picker.indexOf('<label'), picker.indexOf('>', picker.indexOf('<label')))
    expect(label).toContain('hit-target')
    expect(label).not.toContain('overflow-hidden')
    const input = picker.slice(picker.indexOf('<input'), picker.indexOf('/>', picker.indexOf('<input')))
    expect(input).toContain('size-full')
  })
})
