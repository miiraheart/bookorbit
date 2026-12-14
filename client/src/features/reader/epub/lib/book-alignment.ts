// The reader applies its justify/start choice to body text with `!important`, so it wins over
// publisher rules such as `p { text-align: left }`. Applied blindly, that also flattens text the
// book deliberately centres or sets against the end edge (epigraphs, scene breaks, signatures),
// whether the book does it with a class, an inline style, an `align` attribute or a centred
// parent. Each chapter is therefore measured once with the reader rule switched off, and every
// element the book aligns that way is marked so the reader rule skips it.

import { BODY_TEXT_BLOCKS, DIV_PARAGRAPHS, markTextBlocks } from './text-blocks'

export const BOOK_ALIGNMENT_ATTRIBUTE = 'data-bookorbit-book-align'
/** On a paragraph the book sets apart with a larger top margin than the rest (a scene break): its margin stays. */
export const BOOK_BREAK_ATTRIBUTE = 'data-bookorbit-book-break'
/** On the root while the chapter is measured; the reader's rules that would hide the book's own values skip it. */
export const ALIGNMENT_PROBE_ATTRIBUTE = 'data-bookorbit-align-probe'
/** A top margin this much above the chapter's usual one marks a break, not rounding. */
const BREAK_MARGIN_PX = 1
const SPACED_PARAGRAPHS = `p, ${DIV_PARAGRAPHS}`

// Scoped like the reader's other body text rules, so a publisher class rule with `!important` does not win.
export function readerTextAlignRule(justify: boolean): string {
  return `html:root:not([${ALIGNMENT_PROBE_ATTRIBUTE}]) body :is(${BODY_TEXT_BLOCKS}):not([${BOOK_ALIGNMENT_ATTRIBUTE}]) {
          text-align: ${justify ? 'justify' : 'start'} !important;
      }`
}

// Start-edge and justified text is ordinary body text, which the reader setting may restyle.
export function keepsBookAlignment(textAlign: string, direction: string): boolean {
  switch (textAlign) {
    case 'center':
    case '-webkit-center':
    case 'end':
      return true
    case 'right':
    case '-webkit-right':
      return direction !== 'rtl'
    case 'left':
    case '-webkit-left':
      return direction === 'rtl'
    default:
      return false
  }
}

export function markBookAlignment(doc: Document): void {
  const root = doc.documentElement
  const view = doc.defaultView
  if (!root || !view || !doc.body) return
  markTextBlocks(doc)
  root.setAttribute(ALIGNMENT_PROBE_ATTRIBUTE, '')
  try {
    const tops: { el: Element; top: number }[] = []
    for (const el of doc.body.querySelectorAll(BODY_TEXT_BLOCKS)) {
      const style = view.getComputedStyle(el)
      el.toggleAttribute(BOOK_ALIGNMENT_ATTRIBUTE, keepsBookAlignment(style.textAlign, style.direction))
      // The block axis, as the reset is written: the right margin in vertical-rl text, not the top.
      const start = style.marginBlockStart || style.marginTop
      // The paragraphs the spacing resets, outside headers: quotes, list items and header lines have margins of their own.
      if (el.matches(SPACED_PARAGRAPHS) && !el.closest('hgroup, header')) tops.push({ el, top: Number.parseFloat(start) || 0 })
    }
    markBreaks(tops)
  } finally {
    root.removeAttribute(ALIGNMENT_PROBE_ATTRIBUTE)
  }
}

/** Marks the paragraphs whose block-start margin stands out from the chapter's usual one (its lower median). */
function markBreaks(tops: { el: Element; top: number }[]): void {
  const sorted = tops.map(({ top }) => top).sort((a, b) => a - b)
  // The lower middle value, so in a chapter of two paragraphs the larger gap still stands out.
  const usual = sorted[Math.floor((sorted.length - 1) / 2)] ?? 0
  for (const { el, top } of tops) el.toggleAttribute(BOOK_BREAK_ATTRIBUTE, top > usual + BREAK_MARGIN_PX)
}
