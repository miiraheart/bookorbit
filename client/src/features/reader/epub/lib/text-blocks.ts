import { INERT_ATTRIBUTE } from '../../comfort/lib/bionic'

/** Marks a `div` that holds running text itself, for books whose paragraphs are divs. */
export const DIV_PARAGRAPH_ATTRIBUTE = 'data-bo-focus-block'
/** On the root of a chapter whose running text is divs (no `p` at all): only there are div paragraphs restyled. */
const DIV_TEXT_ATTRIBUTE = 'data-bo-div-text'
/** On the element around text in a script with joined letters, whatever language the book declares. */
export const JOINED_TEXT_ATTRIBUTE = 'data-bo-joined'
const XHTML_NAMESPACE = 'http://www.w3.org/1999/xhtml'
/** Elements whose text is a value, code or a style sheet, not drawn as text: an element put inside changes it. */
const RAW_TEXT = 'script, style, textarea, title, noscript, template, xmp, iframe, noembed, noframes'
export const SEMANTIC_BLOCKS = 'p, li, blockquote, dd, dt, h1, h2, h3, h4, h5, h6, figcaption, pre, td, th'
/**
 * The running text the reader's typography restyles. Divs count only in a chapter without
 * paragraphs, so verse lines, captions and cell divs in a paragraph chapter keep their own look.
 */
export const DIV_TEXT_ROOT = `:root[${DIV_TEXT_ATTRIBUTE}]`
export const DIV_PARAGRAPHS = `:where(${DIV_TEXT_ROOT}) [${DIV_PARAGRAPH_ATTRIBUTE}]`
export const BODY_TEXT_BLOCKS = `p, li, blockquote, dd, ${DIV_PARAGRAPHS}`
/**
 * Puts the reader's rules above a publisher rule with a class and `!important`
 * (`.chapter p`), as the narration highlight does.
 */
export const READER_SCOPE = 'html:root body'
// An id inside :not() lifts the text colours above a publisher's class rules marked important, which would
// otherwise leave black text on a dark page. Backgrounds keep the low weight so the narration highlight wins.
export const OUTRANK_PUBLISHER = ':not(#bo-page-colour)'
/** Scripts with joined letters, which letter spacing pulls apart. */
export const JOINED_SCRIPT_TEXT = /[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Nko}\p{Script=Mongolian}]/u

/** Text cut where it moves into or out of a joined script, spaces kept with the run before them. */
export function scriptRuns(text: string): { text: string; joined: boolean }[] {
  const runs: { text: string; joined: boolean }[] = []
  for (const piece of text.split(/(\s+)/)) {
    if (!piece) continue
    const last = runs.at(-1)
    const joined = /^\s+$/.test(piece) ? (last?.joined ?? false) : JOINED_SCRIPT_TEXT.test(piece)
    if (last && last.joined === joined) last.text += piece
    else runs.push({ text: piece, joined })
  }
  return runs
}

function whollyJoined(text: string): boolean {
  return scriptRuns(text).every((run) => run.joined || !run.text.trim())
}

/** Marks the divs that hold running text, for line focus in every chapter. */
export function markDivBlocks(doc: Document): void {
  for (const div of Array.from(doc.body?.getElementsByTagName('div') ?? [])) {
    if (div.hasAttribute(DIV_PARAGRAPH_ATTRIBUTE) || div.querySelector(`${SEMANTIC_BLOCKS}, div`)) continue
    if (div.textContent?.trim()) div.setAttribute(DIV_PARAGRAPH_ATTRIBUTE, '')
  }
}

/** Marks a chapter's text blocks once on load: div paragraphs, whether they are its running text, joined scripts. */
export function markTextBlocks(doc: Document): void {
  const body = doc.body
  if (!body) return
  markDivBlocks(doc)
  doc.documentElement.toggleAttribute(DIV_TEXT_ATTRIBUTE, !body.querySelector('p'))
  markJoinedText(doc, body)
}

/**
 * Marks joined-script text so letter spacing skips it. Text wholly in such a script marks its element;
 * a mix wraps only the joined runs, in wrappers the location code skips, so spaced words around them keep their spacing.
 */
function markJoinedText(doc: Document, body: HTMLElement): void {
  const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT)
  const found: Text[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement
    if (!parent || parent.closest(RAW_TEXT) || parent.hasAttribute(JOINED_TEXT_ATTRIBUTE)) continue
    if (JOINED_SCRIPT_TEXT.test(node.textContent ?? '')) found.push(node as Text)
  }
  for (const node of found) {
    const parent = node.parentElement
    const runs = scriptRuns(node.data)
    // The element is marked whole only when all its text is joined: a Latin word inside it would lose its spacing.
    // An HTML wrapper inside SVG or MathML text is not drawn, so there the whole element is marked anyway.
    const inHtml = parent?.namespaceURI === XHTML_NAMESPACE
    if (!inHtml || whollyJoined(parent?.textContent ?? '')) {
      parent?.setAttribute(JOINED_TEXT_ATTRIBUTE, '')
      continue
    }
    const pieces = runs.map((run) => {
      if (!run.joined) return doc.createTextNode(run.text)
      const wrapper = doc.createElement('span')
      wrapper.setAttribute(INERT_ATTRIBUTE, '')
      wrapper.setAttribute(JOINED_TEXT_ATTRIBUTE, '')
      wrapper.textContent = run.text
      return wrapper
    })
    node.replaceWith(...pieces)
  }
}
