/**
 * Bionic-style emphasis: the first part of each word is wrapped in a bold element in the rendered
 * chapter only. The wrappers carry `data-bo-inert`, which the location code skips, so saved
 * positions, bookmarks and highlights stay the same with the emphasis on or off.
 */
export const BIONIC_CLASS = 'bo-bionic'
export const INERT_ATTRIBUTE = 'data-bo-inert'
const APPLIED_ATTRIBUTE = 'data-bo-bionic'
const SKIPPED_TAGS = new Set(['script', 'style', 'pre', 'code', 'kbd', 'samp', 'textarea', 'rt', 'rp', 'svg', 'math', 'title', 'head'])
const WORD = /\p{L}[\p{L}\p{M}]*/gu

/** How many leading letters of a word to embolden. */
export function bionicLength(length: number): number {
  if (length <= 1) return length
  if (length <= 3) return 1
  if (length === 4) return 2
  return Math.ceil(length * 0.4)
}

function isSkipped(node: Node): boolean {
  for (let el = node.parentElement; el; el = el.parentElement) {
    const tag = el.localName.toLowerCase()
    if (SKIPPED_TAGS.has(tag) || el.hasAttribute(INERT_ATTRIBUTE)) return true
  }
  return false
}

function transformText(doc: Document, node: Text): boolean {
  const text = node.data
  WORD.lastIndex = 0
  if (!WORD.test(text)) return false
  WORD.lastIndex = 0
  const fragment = doc.createDocumentFragment()
  let cursor = 0
  for (const match of text.matchAll(WORD)) {
    const start = match.index ?? 0
    const word = match[0]
    const bold = bionicLength(word.length)
    if (start > cursor) fragment.append(doc.createTextNode(text.slice(cursor, start)))
    const head = doc.createElement('b')
    head.className = BIONIC_CLASS
    head.setAttribute(INERT_ATTRIBUTE, '')
    head.textContent = word.slice(0, bold)
    fragment.append(head)
    if (bold < word.length) fragment.append(doc.createTextNode(word.slice(bold)))
    cursor = start + word.length
  }
  if (cursor < text.length) fragment.append(doc.createTextNode(text.slice(cursor)))
  node.replaceWith(fragment)
  return true
}

export function applyBionic(doc: Document): number {
  const body = doc.body
  if (!body || doc.documentElement.hasAttribute(APPLIED_ATTRIBUTE)) return 0
  doc.documentElement.setAttribute(APPLIED_ATTRIBUTE, '')
  const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!isSkipped(node)) nodes.push(node as Text)
  }
  let changed = 0
  for (const node of nodes) if (transformText(doc, node)) changed++
  return changed
}

export function removeBionic(doc: Document): boolean {
  if (!doc.documentElement.hasAttribute(APPLIED_ATTRIBUTE)) return false
  doc.documentElement.removeAttribute(APPLIED_ATTRIBUTE)
  const parents = new Set<Node>()
  for (const el of Array.from(doc.querySelectorAll(`b.${BIONIC_CLASS}[${INERT_ATTRIBUTE}]`))) {
    if (el.parentNode) parents.add(el.parentNode)
    el.replaceWith(doc.createTextNode(el.textContent ?? ''))
  }
  for (const parent of parents) parent.normalize()
  return true
}
