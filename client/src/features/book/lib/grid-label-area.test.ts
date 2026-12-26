import { describe, expect, it } from 'vitest'
import { gridLabelAreaHeight } from './grid-label-area'

describe('gridLabelAreaHeight', () => {
  it('keeps no room when the details sit on the cover', () => {
    expect(gridLabelAreaHeight('hover-overlay', 'author')).toBe(0)
  })

  it('keeps one line under the cover for the title alone', () => {
    expect(gridLabelAreaHeight('below-cover', 'hidden')).toBe(24)
  })

  it('keeps two lines under the cover when a second label shows', () => {
    expect(gridLabelAreaHeight('below-cover', 'author')).toBe(40)
  })
})
