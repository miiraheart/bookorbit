import { describe, expect, it } from 'vitest'
import { columnsThatFit, followOffset, minColumnWidth } from '../lib/follow'

describe('centring maths', () => {
  const view = { viewport: 800, content: 10_000 }

  it('puts the middle of the sentence at 45 % of the view', () => {
    const offset = followOffset({ ...view, top: 3000, height: 40 }, 'middle')
    expect(3000 + 20 - offset).toBe(360)
  })

  it('puts it at a third of the view for the upper setting', () => {
    const offset = followOffset({ ...view, top: 3000, height: 60 }, 'upper')
    expect(Math.round(3000 + 30 - offset)).toBe(267)
  })

  it('cannot scroll above the chapter start or past its end', () => {
    expect(followOffset({ ...view, top: 100, height: 30 }, 'middle')).toBe(0)
    expect(followOffset({ ...view, top: 9_950, height: 30 }, 'middle')).toBe(9_200)
  })

  it('keeps the top of a sentence taller than the view in sight instead of its middle', () => {
    const offset = followOffset({ ...view, top: 4000, height: 1500 }, 'middle')
    expect(offset).toBe(4000 - 48)
    expect(offset).toBeLessThanOrEqual(4000)
  })
})

describe('columns at large text sizes', () => {
  it('drops to one column on a desktop at 72 px', () => {
    expect(columnsThatFit(1440, 72, 2)).toBe(1)
  })

  it('keeps two columns at 16 px on the same screen', () => {
    expect(columnsThatFit(1440, 16, 2)).toBe(2)
  })

  it('widens the page at 72 px so a line still holds about 25 characters', () => {
    expect(minColumnWidth(72)).toBe(900)
    expect(minColumnWidth(16)).toBe(200)
  })

  it('never asks for more than the setting, nor fewer than one', () => {
    expect(columnsThatFit(4000, 12, 3)).toBe(3)
    expect(columnsThatFit(390, 72, 2)).toBe(1)
    expect(columnsThatFit(0, 72, 2)).toBe(2)
  })
})
