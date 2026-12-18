import { computed } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import { ANKI_DEFAULT_DECK_NAME, type WordExportScope } from '@bookorbit/types'
import { wordsApi, WordsApiError } from '../api/words.api'
import { ANKI_CONNECT_DEFAULT_URL, AnkiConnectClient, AnkiConnectError, isSafari, type AnkiFailure } from '../lib/anki-connect'

export interface AnkiPreferences {
  url: string
  apiKey: string
  deck: string
  sendOnSave: boolean
}

const DECK_NAME_MAX = 100

/** AnkiConnect lives on this computer, so its settings stay in this browser. */
const prefs = useLocalStorage<AnkiPreferences>(
  'words:anki',
  { url: ANKI_CONNECT_DEFAULT_URL, apiKey: '', deck: ANKI_DEFAULT_DECK_NAME, sendOnSave: false },
  { mergeDefaults: true },
)

/** The deck a package lands in: the one she named, or the default when the field is empty. */
export function ankiDeckName(deck: string): string {
  return deck.trim().slice(0, DECK_NAME_MAX) || ANKI_DEFAULT_DECK_NAME
}

export type AnkiSendTarget = { ids: number[] } | { scope: WordExportScope; id?: number }

export type AnkiSendFailure = AnkiFailure | 'server'

export interface AnkiSendResult {
  sent: number
  failure: AnkiSendFailure | null
  message: string | null
}

/** One send at a time from this page: two imports of the same words at once would race in Anki. */
let queue: Promise<unknown> = Promise.resolve()

export function useAnki(makeClient = (p: AnkiPreferences) => new AnkiConnectClient({ url: p.url, apiKey: p.apiKey })) {
  const unsupported = computed(() => typeof navigator !== 'undefined' && isSafari(navigator.userAgent))

  async function test(): Promise<number> {
    return makeClient(prefs.value).version()
  }

  /**
   * Imports the words into Anki as BookOrbit packages, the named ones or a whole scope a page at a
   * time. Each package carries the same guids as the download, so Anki updates what it already has.
   */
  async function sendNow(target: AnkiSendTarget, onProgress?: (sent: number) => void): Promise<AnkiSendResult> {
    const client = makeClient(prefs.value)
    const deck = ankiDeckName(prefs.value.deck)
    let sent = 0
    try {
      for (let page: number | null = 1; page !== null;) {
        const step = await wordsApi.ankiPackage('ids' in target ? target : { ...target, page }, deck)
        if (step.notes > 0) await client.importPackage(step.apkg)
        sent += step.notes
        onProgress?.(sent)
        page = 'ids' in target ? null : step.nextPage
      }
      return { sent, failure: null, message: null }
    } catch (error) {
      if (error instanceof AnkiConnectError) return { sent, failure: error.failure, message: error.message }
      if (error instanceof WordsApiError) return { sent, failure: 'server', message: error.message }
      return { sent, failure: 'bad-response', message: error instanceof Error ? error.message : String(error) }
    }
  }

  function send(target: AnkiSendTarget, onProgress?: (sent: number) => void): Promise<AnkiSendResult> {
    if ('ids' in target && target.ids.length === 0) return Promise.resolve({ sent: 0, failure: null, message: null })
    const run = queue.then(() => sendNow(target, onProgress))
    queue = run.catch(() => undefined)
    return run
  }

  return { prefs, unsupported, test, send }
}
