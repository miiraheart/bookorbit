import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  ankiPackage: vi.fn<(target: unknown, deck: string) => Promise<{ apkg: Blob; notes: number; nextPage: number | null }>>(),
}))
vi.mock('../api/words.api', async (importOriginal) => ({ ...(await importOriginal<typeof import('../api/words.api')>()), wordsApi: api }))

import { WordsApiError } from '../api/words.api'
import { ankiDeckName, useAnki } from '../composables/useAnki'
import { AnkiConnectError } from '../lib/anki-connect'

function step(notes: number, nextPage: number | null) {
  return { apkg: new Blob(['PK']), notes, nextPage }
}

function client() {
  return { version: vi.fn<() => Promise<number>>(), importPackage: vi.fn<(apkg: Blob) => Promise<void>>(() => Promise.resolve()) }
}

describe('sending words to Anki', () => {
  beforeEach(() => vi.clearAllMocks())

  it('imports a whole book a page at a time, into the deck she named, and reports progress', async () => {
    api.ankiPackage.mockResolvedValueOnce(step(200, 2)).mockResolvedValueOnce(step(12, null))
    const anki = client()
    const progress: number[] = []
    const sender = useAnki(() => anki as never)
    sender.prefs.value.deck = '  Mes mots  '
    const result = await sender.send({ scope: 'book', id: 9 }, (sent) => progress.push(sent))
    expect(api.ankiPackage.mock.calls).toEqual([
      [{ scope: 'book', id: 9, page: 1 }, 'Mes mots'],
      [{ scope: 'book', id: 9, page: 2 }, 'Mes mots'],
    ])
    expect(anki.importPackage).toHaveBeenCalledTimes(2)
    expect(progress).toEqual([200, 212])
    expect(result).toEqual({ sent: 212, failure: null, message: null })
  })

  it('runs one send after the other, so two imports never race', async () => {
    let release!: () => void
    const anki = client()
    anki.importPackage.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)))
    api.ankiPackage.mockResolvedValue(step(1, null))
    const sender = useAnki(() => anki as never)
    const first = sender.send({ ids: [1] })
    const second = sender.send({ ids: [2] })
    await vi.waitFor(() => expect(anki.importPackage).toHaveBeenCalledTimes(1))
    expect(api.ankiPackage).toHaveBeenCalledTimes(1)
    release()
    await Promise.all([first, second])
    expect(anki.importPackage).toHaveBeenCalledTimes(2)
  })

  it('tells an Anki failure from a BookOrbit one, and says how many went through first', async () => {
    const anki = client()
    api.ankiPackage.mockResolvedValueOnce(step(200, 2)).mockRejectedValueOnce(new WordsApiError(500, null, 'boom'))
    expect(await useAnki(() => anki as never).send({ scope: 'all' })).toEqual({ sent: 200, failure: 'server', message: 'boom' })
    api.ankiPackage.mockResolvedValueOnce(step(3, null))
    anki.importPackage.mockRejectedValueOnce(new AnkiConnectError('not-running', 'down'))
    expect(await useAnki(() => anki as never).send({ ids: [1, 2, 3] })).toMatchObject({ sent: 0, failure: 'not-running' })
  })

  it('falls back to the default deck when the name is blank, and keeps a long name to 100 characters', () => {
    expect(ankiDeckName('   ')).toBe('BookOrbit Words')
    expect(ankiDeckName('x'.repeat(150))).toHaveLength(100)
  })
})
