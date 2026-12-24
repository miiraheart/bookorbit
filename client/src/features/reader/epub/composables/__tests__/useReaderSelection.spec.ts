import { describe, expect, it } from 'vitest'
import { useReaderSelection } from '../useReaderSelection'

describe('useReaderSelection', () => {
  it('shows selection popup with provided details and clears overlapping id when not given', () => {
    const selection = useReaderSelection()
    selection.overlappingAnnotationId.value = 99
    const getAnchor = () => ({ x: 120, top: 180, bottom: 240 })

    selection.show({
      text: 'Selected text',
      cfi: 'epubcfi(/6/2)',
      range: null,
      getAnchor,
    })

    expect(selection.visible.value).toBe(true)
    expect(selection.text.value).toBe('Selected text')
    expect(selection.cfi.value).toBe('epubcfi(/6/2)')
    expect(selection.getAnchor.value).toBe(getAnchor)
    expect(selection.overlappingAnnotationId.value).toBeNull()
  })

  it("starts reading in the selection's own section, section 0 included, and in the current one without a range", () => {
    const selection = useReaderSelection()
    const range = {} as Range
    const getAnchor = () => ({ x: 0, top: 0, bottom: 0 })

    selection.show({ text: 'Right page', cfi: 'epubcfi(/6/16)', sectionIndex: 7, range, getAnchor })
    expect(selection.sectionIndex.value).toBe(7)
    expect(selection.startSection(6)).toBe(7)

    selection.show({ text: 'First page', cfi: 'epubcfi(/6/2)', sectionIndex: 0, range, getAnchor })
    expect(selection.startSection(6)).toBe(0)

    selection.show({ text: 'A highlight', cfi: 'epubcfi(/6/16)', sectionIndex: 7, range: null, getAnchor })
    expect(selection.startSection(6)).toBe(6)

    selection.show({ text: 'No section', cfi: null, sectionIndex: null, range, getAnchor })
    expect(selection.startSection(6)).toBe(6)
  })

  it('sets overlappingAnnotationId when passed to show()', () => {
    const selection = useReaderSelection()

    selection.show(
      {
        text: 'Highlighted text',
        cfi: 'epubcfi(/6/4!/4/2,/1:0,/1:10)',
        range: null,
        getAnchor: () => ({ x: 100, top: 200, bottom: 240 }),
      },
      42,
    )

    expect(selection.visible.value).toBe(true)
    expect(selection.overlappingAnnotationId.value).toBe(42)
  })

  it('dismisses popup and opens note dialog with provided note body', () => {
    const selection = useReaderSelection()
    selection.visible.value = true
    selection.noteText.value = 'old note'

    selection.openNoteDialog('existing note')

    expect(selection.showNoteDialog.value).toBe(true)
    expect(selection.noteText.value).toBe('existing note')
    expect(selection.visible.value).toBe(false)

    selection.dismiss()
    expect(selection.visible.value).toBe(false)
  })
})
