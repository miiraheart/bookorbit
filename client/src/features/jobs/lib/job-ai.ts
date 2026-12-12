import type { BookCompletion, JobListItem } from '@bookorbit/types'

/**
 * Which kind of model a job leans on. Story guides call a language model through the AI connection;
 * read-along builds run a speech recognition model on this server to line the audio up with the text.
 */
export interface JobAiUse {
  model: 'language' | 'speech'
  /** The model names the job was given, when the server says. */
  names: string[]
}

const SPEECH: JobAiUse = { model: 'speech', names: [] }

export function jobAiUse(item: Pick<JobListItem, 'type' | 'kind' | 'extra'>): JobAiUse | null {
  if (item.type === 'story-guide') return { model: 'language', names: item.extra?.aiModels ?? [] }
  if (item.type === 'read-along') return SPEECH
  if (item.type === 'book-complete' && item.extra?.completion) return completionAiUse(item.extra.completion)
  if (item.type === 'bulk-run' && item.kind === 'book-story-guide') return { model: 'language', names: [] }
  if (item.type === 'bulk-run' && item.kind === 'book-read-aloud') return SPEECH
  return null
}

/** A "complete" runs the speech model once it builds the read-along. */
export function completionAiUse(completion: Pick<BookCompletion, 'state' | 'readAlong'>): JobAiUse | null {
  return completion.state === 'building' || completion.readAlong === 'queued' || completion.readAlong === 'building' ? SPEECH : null
}
