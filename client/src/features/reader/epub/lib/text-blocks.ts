/** Marks a `div` that holds running text itself, for books whose paragraphs are divs. */
export const DIV_PARAGRAPH_ATTRIBUTE = 'data-bo-focus-block'
export const SEMANTIC_BLOCKS = 'p, li, blockquote, dd, dt, h1, h2, h3, h4, h5, h6, figcaption, pre, td, th'
/** The running text the reader's typography restyles, div paragraphs included. */
export const BODY_TEXT_BLOCKS = `p, li, blockquote, dd, [${DIV_PARAGRAPH_ATTRIBUTE}]`
/**
 * Puts the reader's rules above a publisher rule with a class and `!important`
 * (`.chapter p`), as the narration highlight does.
 */
export const READER_SCOPE = 'html:root body'

export function markDivBlocks(doc: Document): void {
  for (const div of Array.from(doc.body?.getElementsByTagName('div') ?? [])) {
    if (div.hasAttribute(DIV_PARAGRAPH_ATTRIBUTE) || div.querySelector(`${SEMANTIC_BLOCKS}, div`)) continue
    if (div.textContent?.trim()) div.setAttribute(DIV_PARAGRAPH_ATTRIBUTE, '')
  }
}
