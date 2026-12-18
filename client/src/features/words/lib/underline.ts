import type { SavedLemma } from '@bookorbit/types'

export const SAVED_WORD_HIGHLIGHT = 'bo-saved-word'
const STYLE_ID = 'bo-saved-word-style'
const SKIP = new Set(['SCRIPT', 'STYLE', 'RT', 'RP'])
const WORD = /[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*/gu

/** Written forms to underline: every saved lemma's forms, except words already known. */
export function formsToUnderline(lemmas: readonly SavedLemma[]): Set<string> {
  const forms = new Set<string>()
  for (const lemma of lemmas) {
    if (lemma.status === 'known') continue
    for (const form of lemma.forms) forms.add(form.toLowerCase().replace(/’/g, "'"))
  }
  return forms
}

/**
 * Ranges over every occurrence of the forms in a chapter. Text is read across text nodes, so a
 * word split by other markup (bold word starts, for one) is still found whole.
 */
export function savedWordRanges(doc: Document, forms: ReadonlySet<string>): Range[] {
  if (!doc.body || forms.size === 0) return []
  const nodes: { node: Text; start: number }[] = []
  let text = ''
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (node.parentElement && SKIP.has(node.parentElement.tagName.toUpperCase())) continue
    nodes.push({ node, start: text.length })
    text += node.data
  }
  const locate = (offset: number, end: boolean): [Text, number] => {
    let lo = 0
    let hi = nodes.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (nodes[mid]!.start < offset || (!end && nodes[mid]!.start === offset)) lo = mid
      else hi = mid - 1
    }
    const entry = nodes[lo]!
    return [entry.node, offset - entry.start]
  }
  const ranges: Range[] = []
  for (const match of text.matchAll(WORD)) {
    const word = match[0].toLowerCase().replace(/’/g, "'")
    const bare = word.replace(/^(?:l|d|j|m|t|s|n|qu|c)'/, '')
    if (!forms.has(word) && !forms.has(bare)) continue
    const start = match.index ?? 0
    const range = doc.createRange()
    range.setStart(...locate(start, false))
    range.setEnd(...locate(start + match[0].length, true))
    ranges.push(range)
  }
  return ranges
}

interface HighlightWindow {
  CSS?: { highlights?: Map<string, unknown> }
  Highlight?: new (...ranges: Range[]) => unknown
}

/** Draws the underline with the CSS Highlight API: nothing is written into the chapter. */
export function paintSavedWords(doc: Document, ranges: Range[], color: string): boolean {
  const win = doc.defaultView as (Window & HighlightWindow) | null
  const registry = win?.CSS?.highlights
  if (!registry || !win?.Highlight) return false
  if (!doc.getElementById(STYLE_ID) && doc.head) {
    const style = doc.createElement('style')
    style.id = STYLE_ID
    doc.head.appendChild(style)
  }
  const style = doc.getElementById(STYLE_ID)
  if (style)
    style.textContent = `::highlight(${SAVED_WORD_HIGHLIGHT}) { text-decoration: underline dotted ${color}; text-decoration-thickness: 0.12em; text-underline-offset: 0.2em; }`
  if (ranges.length === 0) registry.delete(SAVED_WORD_HIGHLIGHT)
  else registry.set(SAVED_WORD_HIGHLIGHT, new win.Highlight(...ranges))
  return true
}

export function clearSavedWords(doc: Document): void {
  const win = doc.defaultView as (Window & HighlightWindow) | null
  win?.CSS?.highlights?.delete(SAVED_WORD_HIGHLIGHT)
}
