import { describe, expect, it } from 'vitest'
import { rawStyleMatches, rawStyleValues } from './raw-styles.mjs'

describe('rawStyleValues', () => {
  it('sees colours that Tailwind joins with _', () => {
    expect(
      rawStyleValues('shadow-[0_0_0_1px_#ff0000] shadow-[0_8px_32px_rgba(0,0,0,0.35)] bg-[linear-gradient(to_right,#fff_0%,#000_100%)]', 'a.vue'),
    ).toEqual({
      'colour #ff0000': 1,
      'colour rgba(0,0,0,0.35)': 1,
      'colour #fff': 1,
      'colour #000': 1,
    })
  })

  it('counts short hex where a colour stands', () => {
    const source = [
      '<svg><stop stop-color="#fff" /></svg>',
      "const options = { color: '#000' }",
      '<div style="color: #abc"></div>',
      '<style>.a { border-color: #123; }</style>',
    ].join('\n')
    expect(rawStyleValues(source, 'a.vue')).toEqual({ 'colour #fff': 1, 'colour #000': 1, 'colour #abc': 1, 'colour #123': 1 })
    expect(rawStyleValues('.a {\n  mask-image: linear-gradient(#000 40%, transparent);\n}', 'b.css')).toEqual({ 'colour #000': 1 })
  })

  it('leaves anchors, ids, issue numbers and entities alone', () => {
    const source = '<a href="#fab">x</a>\n// fixed in #1136\n<span>&#8203;</span>\n<style>#abc .b { margin: 0; }</style>'
    expect(rawStyleValues(source, 'a.vue')).toEqual({})
  })

  it('reads colour functions in any case', () => {
    expect(rawStyleValues('a { color: RGB(255 0 0); background: OKLCH(0.5 0.1 20) }', 'a.css')).toEqual({
      'colour rgb(255 0 0)': 1,
      'colour oklch(0.5 0.1 20)': 1,
    })
  })

  it('gives one key to a colour however it is laid out', () => {
    const prettier = 'a { background: linear-gradient(\n    to right,\n    rgba(0, 0, 0, 0.1) 0%\n  ) }'
    expect(rawStyleValues(prettier, 'a.css')).toEqual(rawStyleValues('a { background: linear-gradient(to right, rgba(0,0,0,0.1) 0%) }', 'a.css'))
    expect(rawStyleValues('shadow-[0_1px_rgb(0_0_0/0.5)]', 'a.vue')).toEqual({ 'colour rgb(0 0 0/0.5)': 1 })
  })

  it('does not count a colour made only of theme tokens', () => {
    const source = [
      'color-mix(in oklch, var(--primary) 5%, transparent)',
      'bg-[color-mix(in_oklch,var(--primary)_22%,transparent)]',
      'color-mix(in srgb, var(--provider-color) var(--provider-fill), transparent)',
      'oklch(from var(--primary) l c calc(h + 30))',
      'color-mix(in oklch, oklch(from var(--accent) l c h) 50%, var(--card))',
      'hsl(var(--border))',
    ].join('\n')
    expect(rawStyleValues(source, 'a.vue')).toEqual({})
  })

  it('still counts a mix or a relative colour with a literal in it', () => {
    expect(rawStyleValues('color-mix(in oklch, var(--primary) 65%, oklch(0.7 0.25 280)) oklch(from rgb(0 0 0) l c h)', 'a.vue')).toEqual({
      'colour color-mix(in oklch,var(--primary) 65%,oklch(0.7 0.25 280))': 1,
      'colour oklch(0.7 0.25 280)': 1,
      'colour oklch(from rgb(0 0 0) l c h)': 1,
      'colour rgb(0 0 0)': 1,
    })
  })

  it('counts a relative colour that keeps none of its origin, and a palette colour as a variable', () => {
    expect(rawStyleValues('oklch(from var(--primary) 0.6 0.2 260)\ncolor-mix(in oklch, var(--color-red-500) 20%, transparent)', 'a.vue')).toEqual({
      'colour oklch(from var(--primary) 0.6 0.2 260)': 1,
      'colour color-mix(in oklch,var(--color-red-500) 20%,transparent)': 1,
    })
  })

  it('does not count a mention with no colour in it', () => {
    expect(rawStyleValues('/** Accepts the rgb() and oklch() forms. */', 'a.ts')).toEqual({})
  })

  it('counts one-off spacing and radius unless built only from tokens', () => {
    expect(rawStyleValues('gap-[3px] rounded-[calc(var(--radius)+2px)] pl-[calc(var(--a)-var(--b))] -mx-[var(--gutter)]', 'a.vue')).toEqual({
      'spacing gap-[3px]': 1,
      'radius rounded-[calc(var(--radius)+2px)]': 1,
    })
  })

  it('counts a colour function left open, up to the end of its line', () => {
    expect(rawStyleValues("const start = 'rgba(0, 0, 0, ' + alpha\nconst x = 1", 'a.ts')).toEqual({ "colour rgba(0,0,0,' + alpha": 1 })
  })

  it('leaves the theme folder its colours', () => {
    expect(rawStyleValues(':root { --primary: oklch(0.6 0.2 260); --ring: #ffffff; }', 'assets/theme/tokens.css')).toEqual({})
  })
})

describe('rawStyleMatches', () => {
  it('gives where each value starts', () => {
    const source = '<div class="p-2">\n  <span class="bg-[#fff] gap-[3px]" />\n</div>'
    expect(rawStyleMatches(source, 'a.vue').map(({ key, index }) => [key, source.slice(0, index).split('\n').length])).toEqual([
      ['colour #fff', 2],
      ['spacing gap-[3px]', 2],
    ])
  })
})
