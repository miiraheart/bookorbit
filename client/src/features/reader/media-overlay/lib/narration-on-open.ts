export interface NarrationOnOpen {
  /** The book has built-in narration and read-along is available to this reader. */
  narrationAvailable: boolean
  openFailed: boolean
  /** A narration session is open already, for this book or another one. */
  sessionOpen: boolean
  /** Read aloud (TTS) is running: its player owns the bottom edge. */
  speechActive: boolean
}

/** Whether opening the book shows the narration player straight away, paused, so no toolbar is needed. */
export function showsNarrationPlayerOnOpen(context: NarrationOnOpen): boolean {
  return context.narrationAvailable && !context.openFailed && !context.sessionOpen && !context.speechActive
}
