import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnkiNotePayload, AnkiNotesPage } from '@bookorbit/types'

const api = vi.hoisted(() => ({
  ankiNotes: vi.fn<(target: unknown) => Promise<AnkiNotesPage>>(),
  ankiSynced: vi.fn<(request: unknown) => Promise<void>>(() => Promise.resolve()),
  blob: vi.fn<(path: string) => Promise<Blob | null>>(() => Promise.resolve(new Blob(['mp3']))),
}))
vi.mock('../api/words.api', () => ({ wordsApi: api }))

import { useAnki } from '../composables/useAnki'
import { AnkiConnectError } from '../lib/anki-connect'

function note(wordId: number, unchanged = false, audio = false): AnkiNotePayload {
  return {
    wordId,
    fields: { BookOrbitId: `bookorbit-word-${wordId}` } as AnkiNotePayload['fields'],
    hash: String(wordId).padStart(64, '0'),
    audio: audio ? { filename: `bookorbit-word-${wordId}.mp3`, url: `/api/v1/words/occurrences/${wordId}/audio` } : null,
    unchanged,
  }
}

function client() {
  return {
    version: vi.fn<() => Promise<number>>(),
    ensureNoteType: vi.fn<() => Promise<void>>(() => Promise.resolve()),
    upsertNote: vi.fn<(n: AnkiNotePayload) => Promise<number>>((n) => Promise.resolve(n.wordId * 100)),
  }
}

describe('sending words to Anki', () => {
  beforeEach(() => vi.clearAllMocks())

  it('walks a whole book page by page and skips the notes Anki already has as they are', async () => {
    api.ankiNotes
      .mockResolvedValueOnce({ notes: [note(1), note(2, true)], nextPage: 2 })
      .mockResolvedValueOnce({ notes: [note(3, false, true)], nextPage: null })
    const anki = client()
    const result = await useAnki(() => anki as never).send({ scope: 'book', id: 9 })
    expect(api.ankiNotes.mock.calls.map((c) => c[0])).toEqual([
      { scope: 'book', id: 9, page: 1 },
      { scope: 'book', id: 9, page: 2 },
    ])
    expect(anki.ensureNoteType).toHaveBeenCalledTimes(1)
    expect(anki.upsertNote.mock.calls.map((c) => c[0].wordId)).toEqual([1, 3])
    expect(api.blob).toHaveBeenCalledWith('/api/v1/words/occurrences/3/audio')
    expect(api.ankiSynced).toHaveBeenCalledWith({ wordId: 3, noteId: 300, hash: note(3).hash })
    expect(result).toEqual({ sent: 2, unchanged: 1, failure: null, message: null })
  })

  it('does not open Anki when every note is already there unchanged', async () => {
    api.ankiNotes.mockResolvedValueOnce({ notes: [note(5, true)], nextPage: null })
    const anki = client()
    expect(await useAnki(() => anki as never).send({ ids: [5] })).toEqual({ sent: 0, unchanged: 1, failure: null, message: null })
    expect(anki.ensureNoteType).not.toHaveBeenCalled()
  })

  it('stops at the first AnkiConnect failure and says how many went through', async () => {
    api.ankiNotes.mockResolvedValueOnce({ notes: [note(1), note(2)], nextPage: null })
    const anki = client()
    anki.upsertNote.mockResolvedValueOnce(100).mockRejectedValueOnce(new AnkiConnectError('not-running', 'down'))
    const result = await useAnki(() => anki as never).send({ ids: [1, 2] })
    expect(result).toMatchObject({ sent: 1, failure: 'not-running' })
    expect(api.ankiSynced).toHaveBeenCalledTimes(1)
  })
})
