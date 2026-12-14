import type { ReadAlongFollowPosition } from '@bookorbit/types'

/** Share of the view height where the middle of the narrated sentence sits. */
export const FOLLOW_RATIOS: Record<ReadAlongFollowPosition, number> = { middle: 0.45, upper: 1 / 3 }

/** Two tops this close belong to one visual line. */
const SAME_LINE_PX = 2

export function sameLine(a: number, b: number): boolean {
  return Math.abs(a - b) <= SAME_LINE_PX
}

/** A sentence taller than this share of the view cannot be centred: its top is kept in view instead. */
const TALL_SENTENCE_SHARE = 0.8
const TALL_SENTENCE_TOP_MARGIN = 0.06

export function isTallSentence(height: number, viewport: number): boolean {
  return height > viewport * TALL_SENTENCE_SHARE
}

export interface FollowGeometry {
  /** Top of the sentence in content coordinates (0 = top of the chapter). */
  top: number
  height: number
  /** Height of the visible view. */
  viewport: number
  /** Full scrollable height of the chapter. */
  content: number
}

/** The scroll offset that puts the sentence at the chosen height, clamped to what can scroll. */
export function followOffset({ top, height, viewport, content }: FollowGeometry, position: ReadAlongFollowPosition): number {
  const wanted = isTallSentence(height, viewport) ? top - viewport * TALL_SENTENCE_TOP_MARGIN : top + height / 2 - viewport * FOLLOW_RATIOS[position]
  const max = Math.max(0, content - viewport)
  return Math.round(Math.max(0, Math.min(max, wanted)))
}

/** At large sizes a column narrower than about 25 characters reads badly, so fewer columns are used. */
export const MIN_COLUMN_CHARACTERS = 25
export const AVERAGE_CHARACTER_EM = 0.5

/** The narrowest column that still holds about 25 characters at this size. */
export function minColumnWidth(fontSize: number): number {
  return Math.round(MIN_COLUMN_CHARACTERS * AVERAGE_CHARACTER_EM * fontSize)
}

export function columnsThatFit(width: number, fontSize: number, requested: number): number {
  if (!(width > 0) || !(fontSize > 0)) return Math.max(1, requested)
  const fit = Math.floor(width / (MIN_COLUMN_CHARACTERS * AVERAGE_CHARACTER_EM * fontSize))
  return Math.max(1, Math.min(requested, fit))
}
