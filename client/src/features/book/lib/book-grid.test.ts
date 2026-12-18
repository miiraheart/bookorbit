import { describe, expect, it } from 'vitest'
import { bookGridColumns } from './book-grid'

describe('bookGridColumns', () => {
  it('gives fixed cover-size tracks that never stretch to fill the row', () => {
    expect(bookGridColumns(130)).toBe('repeat(auto-fill, min(100%, 130px))')
    expect(bookGridColumns(130)).not.toContain('1fr')
  })
})
