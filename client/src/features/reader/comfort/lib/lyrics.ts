import { EPUB_COMFORT_DEFAULTS, isHexColor, type EpubComfortSettings } from '@bookorbit/types'
import { comfortCss } from './comfort-css'
import { contrastRatio } from './contrast'

/** One narrated item of the chapter's overlay: its text target and the sentence it belongs to. */
export interface NarratedItem {
  text: string
  sentence: string | null
}

/** A run of a line's text as printed: a word (or part of one) the voice reads, or the spaces and punctuation around it. */
export interface LyricsToken {
  text: string
  /** The narrated item this text belongs to, or null for text between words. */
  fragment: string | null
  /** The decoded id of that item, to mark the spoken word. */
  id: string | null
  italic: boolean
  bold: boolean
}

/** One line of the lyrics view: one sentence of the book, exactly as printed. */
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

const BLOCKS = 'p, li, blockquote, dd, dt, h1, h2, h3, h4, h5, h6, figcaption, td, th, div, body'
const SKIPPED = new Set(['script', 'style', 'rt', 'rp'])
const ITALIC = new Set(['em', 'i', 'cite'])
const BOLD = new Set(['strong', 'b'])

/** The id part of a SMIL text reference: `chap02.xhtml#s14` gives `s14`. */
export function fragmentId(reference: string | null | undefined): string | null {
  if (!reference) return null
  const hash = reference.indexOf('#')
  const id = hash >= 0 ? reference.slice(hash + 1) : ''
  return id ? decodeURIComponent(id) : null
}

function hrefOf(reference: string): string {
  const hash = reference.indexOf('#')
  return hash >= 0 ? reference.slice(0, hash) : reference
}

/** Consecutive items of one sentence; an item without a sentence is a sentence of its own. */
function groupBySentence(items: NarratedItem[]): NarratedItem[][] {
  const groups: NarratedItem[][] = []
  let key: string | null = null
  for (const item of items) {
    const next = item.sentence ?? item.text
    if (next === key && item.sentence) groups.at(-1)!.push(item)
    else groups.push([item])
    key = next
  }
  return groups
}

function append(tokens: LyricsToken[], token: LyricsToken) {
  const previous = tokens.at(-1)
  let text = token.text
  if (!previous || previous.text.endsWith(' ')) text = text.replace(/^ /, '')
  if (!text) return
  if (previous && previous.fragment === token.fragment && previous.italic === token.italic && previous.bold === token.bold) {
    previous.text += text
    return
  }
  tokens.push({ ...token, text })
}

/** The text of `roots` as printed, cut into runs that belong to a narrated word (by id in `words`) or to none. */
function tokensOf(roots: Element[], words: Map<string, string>): LyricsToken[] {
  const tokens: LyricsToken[] = []
  roots.forEach((root, rootIndex) => {
    if (rootIndex > 0) append(tokens, { text: ' ', fragment: null, id: null, italic: false, bold: false })
    const stop = root.closest(BLOCKS) ?? root
    const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const raw = node.nodeValue
      if (!raw) continue
      const token: LyricsToken = { text: raw.replace(/\s+/g, ' '), fragment: null, id: null, italic: false, bold: false }
      let skipped = false
      for (let el = node.parentElement; el; el = el.parentElement) {
        const name = el.localName
        if (SKIPPED.has(name)) skipped = true
        if (token.id === null && el.id && words.has(el.id)) {
          token.id = el.id
          token.fragment = words.get(el.id)!
        }
        if (ITALIC.has(name)) token.italic = true
        if (BOLD.has(name)) token.bold = true
        if (el === stop) break
      }
      if (!skipped) append(tokens, token)
    }
  })
  const last = tokens.at(-1)
  if (last) last.text = last.text.replace(/ $/, '')
  return tokens.filter((token) => token.text)
}

/**
 * The chapter's sentences for the lyrics view, in narration order, each exactly as printed. A
 * sentence is the target of the overlay's sentence `<seq>` (books narrated word by word) or the
 * narrated item itself (books narrated sentence by sentence). Items of other documents are skipped.
 */
export function buildLyricsChapter(sectionIndex: number, href: string, doc: Document, items: NarratedItem[]): LyricsChapter {
  const lines: LyricsLine[] = []
  const lineOf = new Map<string, number>()
  let previousBlock: Element | null = null
  for (const group of groupBySentence(items.filter((item) => hrefOf(item.text) === href))) {
    const words = new Map<string, string>()
    for (const item of group) {
      const id = fragmentId(item.text)
      if (id) words.set(id, item.text)
    }
    const sentenceId = fragmentId(group[0]!.sentence)
    const sentence = sentenceId ? doc.getElementById(sentenceId) : null
    const roots = sentence ? [sentence] : [...words.keys()].flatMap((id) => doc.getElementById(id) ?? [])
    if (roots.length === 0) continue
    const tokens = tokensOf(roots, words)
    const text = tokens.map((token) => token.text).join('')
    if (!text.trim()) continue
    const block = roots[0]!.closest(BLOCKS)
    const index = lines.length
    lines.push({ index, fragment: group[0]!.text, text, tokens, wordLevel: words.size > 1, paragraphStart: block !== previousBlock })
    previousBlock = block
    for (const id of words.keys()) lineOf.set(id, index)
    if (sentenceId) lineOf.set(sentenceId, index)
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
  comfort: Pick<EpubComfortSettings, 'readAlongHighlightColor' | 'readAlongHighlightStyle' | 'readAlongHighlightOpacity'>
  themeHighlight: string | null
  page: { fg: string; bg: string; isDark: boolean }
}

/**
 * The rule that marks the spoken word in the lyrics view, made by the page's own highlight rule so
 * colour, style and strength match the page. Untouched settings give the page's default tint.
 */
export function lyricsHighlightCss({ comfort, themeHighlight, page }: LyricsHighlightInput): string {
  const selector = `.${LYRICS_WORD_CLASS}`
  const base = `${selector} { background-color: color-mix(in hsl, ${page.fg}, ${page.bg} ${page.isDark ? '75%' : '85%'}); border-radius: 0.15em; box-decoration-break: clone; -webkit-box-decoration-break: clone; }`
  const css = comfortCss({
    comfort: { ...EPUB_COMFORT_DEFAULTS, ...comfort },
    activeClass: LYRICS_WORD_CLASS,
    themeHighlight,
    page,
    followRoom: null,
    largeText: false,
  })
  const own = css.split('\n').filter((rule) => rule.startsWith(selector))
  return [base, ...own].join('\n')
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
