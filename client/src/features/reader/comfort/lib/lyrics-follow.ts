/**
 * Who moved the lyrics view's follow target since the last decision, strongest first: a new chapter,
 * the reader resuming the follow, a new line, a resize or position setting, a new spoken word, and
 * last a row measurement alone.
 */
export type FollowCause = 'chapter' | 'resume' | 'line' | 'layout' | 'word' | 'measure'

export interface FollowChanges {
  chapter: boolean
  paused: boolean
  line: boolean
  layout: boolean
  word: boolean
}

export function followCause(changed: FollowChanges): FollowCause {
  if (changed.chapter) return 'chapter'
  if (changed.paused) return 'resume'
  if (changed.line) return 'line'
  if (changed.layout) return 'layout'
  if (changed.word) return 'word'
  return 'measure'
}

/** The spoken word stays this share of the view below the top, and twice that above the bottom. */
export const WORD_MARGIN_SHARE = 0.1

/** A box in content coordinates (0 = top of the chapter). */
export interface WordBox {
  top: number
  bottom: number
}

export interface FollowState {
  paused: boolean
  cause: FollowCause
  /** The line being read is taller than the view can centre, so it is followed word by word. */
  tall: boolean
  viewport: number
  /** Share of the view height where the spoken word is placed when it has to be brought back. */
  ratio: number
  maxScroll: number
  scrollTop: number
  /** Destination of the smooth follow scroll still in flight, if any. */
  pending: number | null
  previousTarget: number | null
  target: number | null
  word: WordBox | null
}

export type FollowAction =
  | { kind: 'none' }
  | { kind: 'scroll'; top: number; smooth: boolean }
  /** Move by delta at once, then glide on to pending when a smooth follow was in flight. */
  | { kind: 'shift'; delta: number; pending: number | null }

const NONE: FollowAction = { kind: 'none' }

function wordDestination(word: WordBox, s: FollowState): number {
  return Math.min(s.maxScroll, Math.max(0, word.top - s.viewport * s.ratio))
}

function visibleAt(word: WordBox, top: number, viewport: number): boolean {
  return word.top >= top && word.bottom <= top + viewport
}

function comfortableAt(word: WordBox, top: number, viewport: number): boolean {
  const margin = viewport * WORD_MARGIN_SHARE
  return word.top >= top + margin && word.bottom <= top + viewport - margin * 2
}

/**
 * The one rule for moving the lyrics view. A measurement never cancels or outruns a follow: it moves
 * the view and any smooth scroll in flight by the same amount, so the spoken word keeps its place.
 */
export function decideFollow(s: FollowState): FollowAction {
  if (s.paused || s.target === null) return NONE
  const fresh = s.cause !== 'word' && s.cause !== 'measure'
  if (fresh || s.previousTarget === null) {
    const smooth = s.cause === 'line' || s.cause === 'layout'
    const top = s.tall && s.word && !visibleAt(s.word, s.target, s.viewport) ? wordDestination(s.word, s) : s.target
    return { kind: 'scroll', top, smooth }
  }
  const delta = s.target - s.previousTarget
  if (!s.tall) return delta === 0 ? NONE : { kind: 'scroll', top: s.target, smooth: s.pending !== null }
  const landing = (s.pending ?? s.scrollTop) + delta
  if (s.cause === 'word' && s.word && !comfortableAt(s.word, landing, s.viewport)) {
    return { kind: 'scroll', top: wordDestination(s.word, s), smooth: true }
  }
  if (delta === 0) return NONE
  return { kind: 'shift', delta, pending: s.pending === null ? null : s.pending + delta }
}
