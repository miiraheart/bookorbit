import { computed } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import { ANKI_DEFAULT_DECK_NAME, type AnkiNotesPage, type WordExportScope } from '@bookorbit/types'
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
  { url: ANKI_CONNECT_DEFAULT_URL, apiKey: '', deck: ANKI_DEFAULT_DECK_NAME, sendOnSave: false },
  { mergeDefaults: true },
)

export type AnkiSendTarget = { ids: number[] } | { scope: WordExportScope; id?: number }

export interface AnkiSendResult {
  sent: number
  /** Notes Anki already had as they are, so they were not sent again. */
  unchanged: number
  failure: AnkiFailure | null
  message: string | null
}

export function useAnki(makeClient = (p: AnkiPreferences) => new AnkiConnectClient({ url: p.url, apiKey: p.apiKey, deck: p.deck })) {
  const unsupported = computed(() => typeof navigator !== 'undefined' && isSafari(navigator.userAgent))

  async function test(): Promise<number> {
    return makeClient(prefs.value).version()
  }

  /**
   * Sends the notes of the named words, or of a whole scope page by page, adding or updating each by
   * its BookOrbitId and recording what Anki received. Notes Anki already has as they are are skipped.
   */
  async function send(target: AnkiSendTarget): Promise<AnkiSendResult> {
    if ('ids' in target && target.ids.length === 0) return { sent: 0, unchanged: 0, failure: null, message: null }
    const client = makeClient(prefs.value)
    let sent = 0
    let unchanged = 0
    let noteTypeReady = false
    try {
      for (let page: number | null = 1; page !== null;) {
        const step: AnkiNotesPage = 'ids' in target ? await wordsApi.ankiNotes({ ids: target.ids }) : await wordsApi.ankiNotes({ ...target, page })
        for (const note of step.notes) {
          if (note.unchanged) {
            unchanged++
            continue
          }
          if (!noteTypeReady) {
            await client.ensureNoteType()
            noteTypeReady = true
          }
          const audio = note.audio ? await wordsApi.blob(note.audio.url) : null
          const noteId = await client.upsertNote(note, audio)
          await wordsApi.ankiSynced({ wordId: note.wordId, noteId, hash: note.hash })
          sent++
        }
        page = step.nextPage
      }
      return { sent, unchanged, failure: null, message: null }
    } catch (error) {
      if (error instanceof AnkiConnectError) return { sent, unchanged, failure: error.failure, message: error.message }
      return { sent, unchanged, failure: 'bad-response', message: error instanceof Error ? error.message : String(error) }
    }
  }

  return { prefs, unsupported, test, send }
}
