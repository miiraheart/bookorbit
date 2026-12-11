export interface LyricsLine {
  fragment: string
  text: string
}

export interface LyricsWindow {
  previous: LyricsLine[]
  current: LyricsLine | null
  next: LyricsLine[]
}

export const LYRICS_BEFORE = 1
export const LYRICS_AFTER = 2

/** The id part of a SMIL text reference: `chap02.xhtml#s14` gives `s14`. */
export function fragmentId(reference: string | null | undefined): string | null {
  if (!reference) return null
  const hash = reference.indexOf('#')
  const id = hash >= 0 ? reference.slice(hash + 1) : ''
  return id ? decodeURIComponent(id) : null
}

/** The current line, the one before it and the two after it, in reading order. */
export function lyricsWindow(lines: LyricsLine[], currentFragment: string | null, before = LYRICS_BEFORE, after = LYRICS_AFTER): LyricsWindow {
  const id = fragmentId(currentFragment)
  const index = id ? lines.findIndex((line) => fragmentId(line.fragment) === id) : -1
  if (index < 0) return { previous: [], current: null, next: [] }
  return {
    previous: lines.slice(Math.max(0, index - before), index),
    current: lines[index] ?? null,
    next: lines.slice(index + 1, index + 1 + after),
  }
}

/** Reads each narrated sentence's text from the chapter, in narration order, skipping blank ones. */
export function lyricsLines(doc: Document | null, fragments: string[]): LyricsLine[] {
  if (!doc) return []
  const lines: LyricsLine[] = []
  for (const fragment of fragments) {
    const id = fragmentId(fragment)
    const text = id ? doc.getElementById(id)?.textContent?.replace(/\s+/g, ' ').trim() : ''
    if (text) lines.push({ fragment, text })
  }
  return lines
}
