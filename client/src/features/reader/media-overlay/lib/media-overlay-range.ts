type MediaOverlayItem = { text: string }

// The element a SMIL <text> reference narrates, looked up the way foliate's
// resolveHref does, so starting and highlighting agree on the element.
function narratedElement(doc: Document, text: string): Element | null {
  const id = text.split('#')[1]
  if (!id) return null
  return doc.getElementById(id) ?? doc.getElementsByName(id)[0] ?? null
}

// Accepts the SMIL entries whose narrated element overlaps `range`, so
// foliate, which walks entries in reading order, starts at the first narrated
// sentence the range touches.
//
// Only the overlay knows which ids are narrated. Storyteller wraps each
// sentence in its own span but keeps the book's inline elements inside it with
// their ids (Kobo's `kobo.N.N`, calibre's `calibre_link-N`), so the id nearest
// the selected text is often one no SMIL entry names.
export function mediaOverlayEntriesOverlapping(range: Range): (item: MediaOverlayItem) => boolean {
  const doc = range.startContainer.ownerDocument ?? (range.startContainer as Document)
  return (item) => {
    const element = narratedElement(doc, item.text)
    if (!element) return false
    try {
      return range.intersectsNode(element)
    } catch {
      return false
    }
  }
}

// For a chapter that starts inside a text file: accepts what is narrated at `start`, around it or after it.
export function mediaOverlayEntriesFrom(start: Element): (item: MediaOverlayItem) => boolean {
  const doc = start.ownerDocument
  return (item) => {
    const element = narratedElement(doc, item.text)
    if (!element) return false
    const { DOCUMENT_POSITION_FOLLOWING, DOCUMENT_POSITION_CONTAINS } = Node
    return element === start || !!(start.compareDocumentPosition(element) & (DOCUMENT_POSITION_FOLLOWING | DOCUMENT_POSITION_CONTAINS))
  }
}

type SentenceItem = { text: string; sentence?: string | null }

// For a tap: accepts the first item of the sentence `range` touches (the sentence element itself, or
// one of its items), so a book narrated word by word plays the tapped sentence from its start (a
// fingertip covers two or three words). Items without a sentence are taken on their own.
export function mediaOverlaySentenceTouching(range: Range): (item: SentenceItem, index: number, items: SentenceItem[]) => boolean {
  const touches = mediaOverlayEntriesOverlapping(range)
  return (item, index, items) => {
    if (!item.sentence) return touches(item)
    if (index > 0 && items[index - 1]?.sentence === item.sentence) return false
    if (touches({ text: item.sentence })) return true
    for (let i = index; i < items.length && items[i]?.sentence === item.sentence; i++) {
      if (touches(items[i]!)) return true
    }
    return false
  }
}
