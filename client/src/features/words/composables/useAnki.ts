import { computed } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import { wordsApi } from '../api/words.api'
import { ANKI_CONNECT_DEFAULT_URL, AnkiConnectClient, AnkiConnectError, isSafari, type AnkiFailure } from '../lib/anki-connect'

export interface AnkiPreferences {
  url: string
  apiKey: string
  deck: string
  sendOnSave: boolean
}

/** AnkiConnect lives on this computer, so its settings stay in this browser. */
const prefs = useLocalStorage<AnkiPreferences>(
  'words:anki',
  { url: ANKI_CONNECT_DEFAULT_URL, apiKey: '', deck: 'BookOrbit Words', sendOnSave: false },
  { mergeDefaults: true },
)

export interface AnkiSendResult {
  sent: number
  failure: AnkiFailure | null
  message: string | null
}

export function useAnki(makeClient = (p: AnkiPreferences) => new AnkiConnectClient({ url: p.url, apiKey: p.apiKey, deck: p.deck })) {
  const unsupported = computed(() => typeof navigator !== 'undefined' && isSafari(navigator.userAgent))

  async function test(): Promise<number> {
    return makeClient(prefs.value).version()
  }

  /** Sends the words' notes, adding or updating each by its BookOrbitId, and records what was sent. */
  async function send(wordIds: number[]): Promise<AnkiSendResult> {
    if (wordIds.length === 0) return { sent: 0, failure: null, message: null }
    const client = makeClient(prefs.value)
    let sent = 0
    try {
      await client.ensureNoteType()
      for (const note of await wordsApi.ankiNotes(wordIds)) {
        const audio = note.audio ? await wordsApi.blob(note.audio.url) : null
        const noteId = await client.upsertNote(note, audio)
        await wordsApi.ankiSynced({ wordId: note.wordId, noteId, hash: note.hash })
        sent++
      }
      return { sent, failure: null, message: null }
    } catch (error) {
      if (error instanceof AnkiConnectError) return { sent, failure: error.failure, message: error.message }
      return { sent, failure: 'bad-response', message: error instanceof Error ? error.message : String(error) }
    }
  }

  return { prefs, unsupported, test, send }
}
