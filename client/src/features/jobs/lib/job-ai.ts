import type { JobListItem } from '@bookorbit/types'

/**
 * Which kind of model a job leans on. Story guides call a language model through the AI connection;
 * read-along builds run the speech model in the read-aloud worker to line the audio up with the text.
 */
export interface JobAiUse {
  model: 'language' | 'speech'
  /** The model names the job was given, when the server says. */
  names: string[]
}

export const SPEECH_AI_USE: JobAiUse = { model: 'speech', names: [] }

export function jobAiUse(item: Pick<JobListItem, 'type' | 'kind' | 'extra'>): JobAiUse | null {
  if (item.type === 'story-guide') return { model: 'language', names: item.extra?.aiModels ?? [] }
  if (item.type === 'read-along') return SPEECH_AI_USE
  if (item.type === 'bulk-run' && item.kind === 'book-story-guide') return { model: 'language', names: [] }
  if (item.type === 'bulk-run' && item.kind === 'book-read-aloud') return SPEECH_AI_USE
  return null
}
