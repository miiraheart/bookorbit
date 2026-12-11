export interface LyricsPart {
  fragment: string
  text: string
}

/** One line of the lyrics view: a narrated sentence, made of one or more narrated fragments. */
export interface LyricsLine {
  /** The first fragment: where playback starts when the line is tapped. */
  fragment: string
  text: string
  parts: LyricsPart[]
}

export interface LyricsWindow {
  previous: LyricsLine[]
  current: LyricsLine | null
  next: LyricsLine[]
}

export const LYRICS_BEFORE = 1
export const LYRICS_AFTER = 2

/** Below this many words per fragment, the overlay narrates word by word and lines are rebuilt as sentences. */
const WORD_LEVEL_AVERAGE = 2.5
const SENTENCE_END = /[.!?…]["'”’»)\]]*$/
const MAX_PARTS_PER_LINE = 60
const BLOCKS = 'p, li, blockquote, dd, dt, h1, h2, h3, h4, h5, h6, figcaption, td, th, div'

/** The id part of a SMIL text reference: `chap02.xhtml#s14` gives `s14`. */
export function fragmentId(reference: string | null | undefined): string | null {
  if (!reference) return null
  const hash = reference.indexOf('#')
  const id = hash >= 0 ? reference.slice(hash + 1) : ''
  return id ? decodeURIComponent(id) : null
}

function holds(line: LyricsLine, id: string): boolean {
  return line.parts.some((part) => fragmentId(part.fragment) === id)
}

/** The current line, the one before it and the two after it, in reading order. */
export function lyricsWindow(lines: LyricsLine[], currentFragment: string | null, before = LYRICS_BEFORE, after = LYRICS_AFTER): LyricsWindow {
  const id = fragmentId(currentFragment)
  const index = id ? lines.findIndex((line) => holds(line, id)) : -1
  if (index < 0) return { previous: [], current: null, next: [] }
  return {
    previous: lines.slice(Math.max(0, index - before), index),
    current: lines[index] ?? null,
    next: lines.slice(index + 1, index + 1 + after),
  }
}

function lineOf(parts: LyricsPart[]): LyricsLine {
  return { fragment: parts[0]!.fragment, text: parts.map((part) => part.text).join(' '), parts }
}

/**
 * Reads each narrated fragment's text from the chapter, in narration order, skipping blank ones.
 * Overlays narrated word by word are regrouped into sentences (never across a paragraph), so the
 * lyrics view shows whole sentences whatever the overlay granularity.
 */
export function lyricsLines(doc: Document | null, fragments: string[]): LyricsLine[] {
  if (!doc) return []
  const items: { part: LyricsPart; block: Element | null }[] = []
  for (const fragment of fragments) {
    const id = fragmentId(fragment)
    const el = id ? doc.getElementById(id) : null
    const text = el?.textContent?.replace(/\s+/g, ' ').trim()
    if (el && text) items.push({ part: { fragment, text }, block: el.parentElement?.closest(BLOCKS) ?? null })
  }
  if (items.length === 0) return []

  const words = items.reduce((sum, item) => sum + item.part.text.split(' ').length, 0)
  if (words / items.length > WORD_LEVEL_AVERAGE) return items.map((item) => lineOf([item.part]))

  const lines: LyricsLine[] = []
  let current: LyricsPart[] = []
  let block: Element | null = null
  for (const item of items) {
    if (current.length > 0 && (item.block !== block || current.length >= MAX_PARTS_PER_LINE)) {
      lines.push(lineOf(current))
      current = []
    }
    current.push(item.part)
    block = item.block
    if (SENTENCE_END.test(item.part.text)) {
      lines.push(lineOf(current))
      current = []
    }
  }
  if (current.length > 0) lines.push(lineOf(current))
  return lines
}
