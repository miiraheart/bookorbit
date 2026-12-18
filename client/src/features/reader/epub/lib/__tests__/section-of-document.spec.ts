import { describe, expect, it } from 'vitest'
import { sectionOfDocument } from '../section-of-document'

describe('sectionOfDocument', () => {
  const left = {} as Document
  const right = {} as Document
  const contents = [
    { index: 6, doc: left },
    { index: 7, doc: right },
  ]

  it('finds the section a document shows, on either page of a spread', () => {
    expect(sectionOfDocument(contents, left)).toBe(6)
    expect(sectionOfDocument(contents, right)).toBe(7)
  })

  it('is null for a document that is not shown', () => {
    expect(sectionOfDocument(contents, {} as Document)).toBeNull()
    expect(sectionOfDocument(undefined, left)).toBeNull()
  })
})
