import { isHexColor, type EpubComfortSettings } from '@bookorbit/types'
import { narrationHighlightCss } from './narration-highlight'
import { contrastRatio } from './contrast'
import { blockOf, fragmentId, narratedElementIn, sentencePieces, tokensOf, type LyricsToken, type NarratedItem } from './lyrics-sentences'

export { fragmentId, narratedElementIn, type LyricsToken, type NarratedItem }

/** One line of the lyrics view: one sentence of the book, exactly as printed. */
/** Scripts with joined letters, which letter spacing pulls apart (the page leaves them unspaced too). */
export const JOINED_SCRIPT_TEXT = /[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Nko}\p{Script=Mongolian}]/u

export interface LyricsLine {
  index: number
  /** Its first narrated item: where playback starts when the line is tapped. */
  fragment: string
  text: string
  tokens: LyricsToken[]
  /** More than one narrated item: the book is narrated word by word and the spoken word is marked. */
  wordLevel: boolean
  paragraphStart: boolean
}

export interface LyricsChapter {
  sectionIndex: number
  lines: LyricsLine[]
  /** Any word or sentence id of the chapter to the index of its line. */
  lineOf: Map<string, number>
}

export const LYRICS_MIN_CONTRAST = 3

function hrefOf(reference: string): string {
  const hash = reference.indexOf('#')
  return hash >= 0 ? reference.slice(0, hash) : reference
}

/** The chapter's sentences for the lyrics view, in narration order, each exactly as printed. Items of other documents are skipped. */
export function buildLyricsChapter(sectionIndex: number, href: string, doc: Document, items: NarratedItem[]): LyricsChapter {
  const lines: LyricsLine[] = []
  const lineOf = new Map<string, number>()
  let previousBlock: Element | null = null
  for (const piece of sentencePieces(
    doc,
    items.filter((item) => hrefOf(item.text) === href),
  )) {
    const words = new Map<string, string>()
    for (const item of piece.items) {
      const id = fragmentId(item.text)
      if (id) words.set(id, item.text)
    }
    const tokens = tokensOf(piece, words)
    const text = tokens.map((token) => token.text).join('')
    if (!text.trim()) continue
    const block = blockOf(piece.range.startContainer)
    const index = lines.length
    lines.push({ index, fragment: piece.items[0]!.text, text, tokens, wordLevel: words.size > 1, paragraphStart: block !== previousBlock })
    previousBlock = block
    for (const id of words.keys()) lineOf.set(id, index)
    if (piece.sentenceId) lineOf.set(piece.sentenceId, index)
  }
  return { sectionIndex, lines, lineOf }
}

/** The line narration is on: by the narrated item, else by its sentence. A map lookup, never a scan. */
export function currentLineIndex(chapter: LyricsChapter | null, fragment: string | null, sentence: string | null): number | null {
  if (!chapter) return null
  for (const reference of [fragment, sentence]) {
    const index = chapter.lineOf.get(fragmentId(reference) ?? '')
    if (index !== undefined) return index
  }
  return null
}

export const LYRICS_WORD_CLASS = 'bo-lyrics-word'

export interface LyricsHighlightInput {
  comfort: Pick<EpubComfortSettings, 'readAlongHighlightColor' | 'readAlongHighlightStyle' | 'readAlongHighlightOpacity' | 'readAlongHighlightUnit'>
  themeHighlight: string | null
  page: { fg: string; bg: string; link: string }
}

/** The lyrics view shows sentences, so a spoken word is marked except when she chose to light whole sentences. */
export function lyricsMarksWords(comfort: Pick<EpubComfortSettings, 'readAlongHighlightUnit'>): boolean {
  return comfort.readAlongHighlightUnit !== 'sentence'
}

/**
 * The rule that marks the spoken word in the lyrics view: the page's own narration highlight with
 * the lyrics word as the narrated item, so colour, style, strength and default tint match the page.
 */
export function lyricsHighlightCss({ comfort, themeHighlight, page }: LyricsHighlightInput): string {
  if (!lyricsMarksWords(comfort)) return ''
  return narrationHighlightCss({ comfort: { ...comfort, readAlongHighlightUnit: 'word' }, activeClass: LYRICS_WORD_CLASS, themeHighlight, page })
}

function mixHex(fg: string, bg: string, weight: number): string {
  const channel = (hex: string, at: number) => Number.parseInt(hex.slice(at, at + 2), 16)
  return `#${[1, 3, 5]
    .map((at) => Math.round(channel(fg, at) * weight + channel(bg, at) * (1 - weight)))
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('')}`
}

/** The colour of the lines not being read: softer than the text, still at least 3 to 1 against the page. */
export function mutedLyricsColor(fg: string, bg: string): string {
  if (!isHexColor(fg) || !isHexColor(bg)) return fg
  for (let weight = 0.55; weight < 1; weight += 0.05) {
    const color = mixHex(fg, bg, weight)
    if (contrastRatio(color, bg) >= LYRICS_MIN_CONTRAST) return color
  }
  return fg
}
