import { BOOK_COMPLETION_TERMINAL_STATES, type BookCompletion, type BookCompletionHalf } from '@bookorbit/types'

/** Still worth reading again: under way, or stopped while its read-along job still runs. */
export function completionOpen(completion: BookCompletion): boolean {
  if (completion.readAlong === 'queued' || completion.readAlong === 'building') return true
  return !BOOK_COMPLETION_TERMINAL_STATES.includes(completion.state)
}

/** A stored reason is a code, sometimes followed by the service's own sentence after a colon. */
export function reasonCode(reason: string | null): string | null {
  if (!reason) return null
  return reason.split(':')[0]!.trim() || null
}

/** The services write their own sentences in English: one is shown only on a page read in English, never inside translated text. */
export function serverSentence(sentence: string | null, locale: string): string | null {
  return sentence && locale.toLowerCase().startsWith('en') ? sentence : null
}

export function reasonDetail(reason: string | null): string | null {
  if (!reason) return null
  const at = reason.indexOf(':')
  return at === -1 ? null : reason.slice(at + 1).trim() || null
}

/** What one half says: a request's status, or "in library" for a copy that was already there. */
export function halfStatusKey(half: BookCompletionHalf): string | null {
  if (half.status) return `bookRequests.status.${half.status}`
  return half.bookId !== null ? 'onShelf' : null
}
