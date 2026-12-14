import { ALIGNMENT_PROBE_ATTRIBUTE, BOOK_BREAK_ATTRIBUTE } from './book-alignment'
import { BODY_TEXT_BLOCKS, DIV_PARAGRAPHS, DIV_TEXT_ROOT, JOINED_TEXT_ATTRIBUTE, READER_SCOPE } from './text-blocks'

/** Running text in the reader's scope. */
export const BODY_TEXT = `${READER_SCOPE} :is(${BODY_TEXT_BLOCKS})`
/** Running text outside a header, where the book's own hyphenation and margins stay. */
export const HYPHENATED_TEXT = `${BODY_TEXT}:not(:is(hgroup, header) *)`
/** Scripts with joined letters, which letter spacing pulls apart. */
const JOINED_SCRIPT_LANGUAGES = ['ar', 'fa', 'ur', 'ps', 'sd', 'ug', 'ckb', 'ks', 'syr', 'nqo']
const JOINED_SCRIPT = JOINED_SCRIPT_LANGUAGES.map((lang) => `:lang(${lang})`).join(', ')

export const HYPHENS_OFF = 'hyphens: none !important; -webkit-hyphens: none !important;'

export interface BodyTextInput {
  lineHeight: number
  hyphenate: boolean
  /** Null leaves the book's own margins. */
  paragraphSpacing: number | null
  letterSpacing: number | null
  wordSpacing: number | null
  textIndent: number | null
}

/** Line height, hyphenation, spacing and indent of running text, div paragraphs included. */
export function bodyTextRules(input: BodyTextInput): string {
  const rules = [
    `${BODY_TEXT} { line-height: ${input.lineHeight} !important; }`,
    // Off wins over the book (soft hyphens included); on is only a default, so verse a book sets unhyphenated stays so.
    input.hyphenate
      ? // Div paragraphs inherit it from the body, so a section the book sets unhyphenated stays so.
        `p, li, blockquote, dd, :where(${DIV_TEXT_ROOT}) body { hyphens: auto; -webkit-hyphens: auto; }`
      : `${HYPHENATED_TEXT} { ${HYPHENS_OFF} }`,
  ]
  if (input.paragraphSpacing !== null) {
    // Skipped while the chapter is measured, so the book's own top margins can be read to find its breaks.
    const paragraphs = `html:root:not([${ALIGNMENT_PROBE_ATTRIBUTE}]) body :is(p, ${DIV_PARAGRAPHS}):not(:is(hgroup, header) *)`
    rules.push(
      `${paragraphs} { margin-block-end: ${input.paragraphSpacing}em !important; }`,
      `${paragraphs}:not([${BOOK_BREAK_ATTRIBUTE}]) { margin-block-start: 0 !important; }`,
    )
  }
  if (input.letterSpacing !== null) {
    rules.push(
      `${BODY_TEXT} { letter-spacing: ${input.letterSpacing}em !important; }`,
      // After the rule above and as specific, and on any element, so joined text inside spaced text does not inherit it.
      `${READER_SCOPE} :is(${JOINED_SCRIPT}, [${JOINED_TEXT_ATTRIBUTE}]) { letter-spacing: normal !important; }`,
    )
  }
  if (input.wordSpacing !== null) rules.push(`${BODY_TEXT} { word-spacing: ${input.wordSpacing}em !important; }`)
  if (input.textIndent !== null) {
    rules.push(
      `${READER_SCOPE} p { text-indent: ${input.textIndent}em !important; }`,
      `${READER_SCOPE} :is(hgroup, header, figure, figcaption, blockquote, li) > p { text-indent: unset !important; }`,
    )
  }
  return rules.join('\n')
}
