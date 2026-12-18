import { BOOK_COMPLETION_TERMINAL_STATES, type BookCompletion, type BookCompletionHalf, type BulkRequestBatch } from '@bookorbit/types'

/** Where one half of a "complete" stands, as the sheet says it: a key under `live.` and its parameters. */
export interface LiveLine {
  key: string
  params?: Record<string, unknown>
  /** 0 to 100 while something measurable runs. */
  percent: number | null
}

/** The read-along worker's stages, named the way the read-along card names them. */
const STAGE_STEP: Record<string, string> = {
  queued: 'queued',
  preparing_audio: 'audio',
  downloading_model: 'speech',
  generating_emissions: 'speech',
  marking_up_ebook: 'text',
  aligning: 'align',
  validating: 'check',
  awaiting_review: 'check',
  publishing: 'publish',
}

export function readAlongStep(stage: string | null): string {
  return (stage && STAGE_STEP[stage]) ?? 'queued'
}

/**
 * One half: a live download tick wins over what was read, then the stored download attempt, then
 * the request's status; a book on the shelf is filed.
 */
export function halfLine(half: BookCompletionHalf, tick: { status: string; progressPercent: number } | undefined): LiveLine | null {
  if (half.bookId !== null) return { key: 'filed', percent: null }
  const download = tick ? { status: tick.status, percent: tick.progressPercent } : half.download
  if (download?.status === 'downloading') return { key: 'downloading', params: { percent: download.percent }, percent: download.percent }
  if (download?.status === 'completed' || download?.status === 'importing') return { key: 'filing', percent: null }
  if (half.status === 'searching' || half.status === 'approved' || half.status === 'pending')
    return { key: half.status === 'searching' ? 'searching' : 'requested', percent: null }
  if (half.status) return { key: `status.${half.status}`, percent: null }
  return null
}

/** The step after both halves: linking, pairing, the read-along with its stage, or the end. */
export function stepLine(completion: BookCompletion): LiveLine | null {
  switch (completion.state) {
    case 'linking':
      return { key: 'linking', percent: null }
    case 'pairing':
      return { key: 'pairing', percent: null }
    case 'building':
      return {
        key: 'building',
        params: { step: readAlongStep(completion.readAlongStage), percent: completion.readAlongPercent ?? 0 },
        percent: completion.readAlongPercent ?? 0,
      }
    case 'review':
      return { key: 'review', percent: null }
    case 'ready':
      return { key: 'ready', percent: 100 }
    default:
      return null
  }
}

export function completionFinished(completion: BookCompletion | undefined): boolean {
  return !!completion && BOOK_COMPLETION_TERMINAL_STATES.includes(completion.state)
}

/**
 * A batch is done once every book was asked for and, for "complete", once every book's complete
 * has ended (ready, or stopped needing a person): asked for is not the same as there.
 */
export function batchSettled(batch: BulkRequestBatch | null, completions: ReadonlyMap<number, BookCompletion>): boolean {
  if (!batch || !batch.items.every((item) => item.status === 'done')) return false
  if (batch.action !== 'complete') return true
  return batch.items.every((item) => item.completionId === null || completionFinished(completions.get(item.completionId)))
}
