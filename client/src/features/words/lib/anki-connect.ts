import { ANKI_NOTE_FIELDS, ANKI_NOTE_TYPE_NAME, type AnkiNotePayload } from '@bookorbit/types'

/** Why a call to AnkiConnect failed, in terms the reader can act on. */
export type AnkiFailure = 'safari' | 'not-running' | 'cors' | 'local-network' | 'api-key' | 'anki-error' | 'bad-response'

export class AnkiConnectError extends Error {
  constructor(
    readonly failure: AnkiFailure,
    message: string,
  ) {
    super(message)
    this.name = 'AnkiConnectError'
  }
}

export interface AnkiConnectSettings {
  url: string
  apiKey: string
  deck: string
}

export const ANKI_CONNECT_DEFAULT_URL = 'http://127.0.0.1:8765'
const ANKI_CONNECT_VERSION = 6
const TIMEOUT_MS = 8000

/** The line to add to AnkiConnect's config so this site may call it. */
export function corsConfigLine(origin: string): string {
  return `"webCorsOriginList": ["http://localhost", "${origin}"]`
}

/** Safari blocks a secure page from calling an http address on the Mac, so AnkiConnect cannot work there. */
export function isSafari(userAgent: string): boolean {
  return /Safari\//.test(userAgent) && !/(Chrome|Chromium|CriOS|Edg|OPR|Firefox|FxiOS)\//.test(userAgent)
}

/**
 * Turns a failed fetch into a reason. A page on https calling AnkiConnect gets an opaque TypeError
 * for every network failure, so the reason is narrowed with what can be known: Chrome's local
 * network permission, then whether Anki answers at all to a request that needs no CORS.
 */
export async function explainFetchFailure(
  error: unknown,
  probe: () => Promise<'reachable' | 'unreachable'>,
  localNetworkState: () => Promise<'granted' | 'denied' | 'prompt' | 'unknown'>,
): Promise<AnkiConnectError> {
  if (error instanceof AnkiConnectError) return error
  const permission = await localNetworkState().catch(() => 'unknown' as const)
  if (permission === 'denied' || permission === 'prompt') {
    return new AnkiConnectError('local-network', 'Chrome is blocking access to apps on this Mac (local network permission)')
  }
  const reachable = await probe().catch(() => 'unreachable' as const)
  if (reachable === 'reachable') return new AnkiConnectError('cors', 'Anki is running but does not allow this site yet (webCorsOriginList)')
  return new AnkiConnectError('not-running', 'Anki is not running, or AnkiConnect is not installed')
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

export class AnkiConnectClient {
  constructor(
    private readonly settings: AnkiConnectSettings,
    private readonly fetchImpl: Fetch = (input, init) => fetch(input, init),
    private readonly userAgent: string = typeof navigator === 'undefined' ? '' : navigator.userAgent,
  ) {}

  async invoke<T>(action: string, params: Record<string, unknown> = {}): Promise<T> {
    if (isSafari(this.userAgent)) throw new AnkiConnectError('safari', 'Safari cannot reach AnkiConnect; use Chrome, or the .apkg file')
    let res: Response
    try {
      res = await this.fetchImpl(this.settings.url, {
        method: 'POST',
        body: JSON.stringify({ action, version: ANKI_CONNECT_VERSION, params, ...(this.settings.apiKey ? { key: this.settings.apiKey } : {}) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        targetAddressSpace: 'local',
      } as RequestInit)
    } catch (error) {
      throw await explainFetchFailure(error, () => this.probe(), localNetworkPermission)
    }
    const body = (await res.json().catch(() => null)) as { result?: T; error?: string | null } | null
    if (!body || !('result' in body)) throw new AnkiConnectError('bad-response', 'AnkiConnect sent an unexpected answer')
    if (body.error) {
      if (/api key|valid key/i.test(body.error)) throw new AnkiConnectError('api-key', 'The AnkiConnect API key is wrong')
      throw new AnkiConnectError('anki-error', body.error)
    }
    return body.result as T
  }

  /** A no-cors request answers even when CORS is not set up, which tells "not running" from "not allowed". */
  private async probe(): Promise<'reachable' | 'unreachable'> {
    try {
      await this.fetchImpl(this.settings.url, { mode: 'no-cors', signal: AbortSignal.timeout(3000) })
      return 'reachable'
    } catch {
      return 'unreachable'
    }
  }

  version(): Promise<number> {
    return this.invoke<number>('version')
  }

  /** Creates the frozen "BookOrbit Word" note type and the deck when they are missing. */
  async ensureNoteType(): Promise<void> {
    const models = await this.invoke<string[]>('modelNames')
    if (!models.includes(ANKI_NOTE_TYPE_NAME)) {
      await this.invoke('createModel', {
        modelName: ANKI_NOTE_TYPE_NAME,
        inOrderFields: [...ANKI_NOTE_FIELDS],
        css: '.card{font-family:system-ui,sans-serif;font-size:20px;text-align:center}.muted{color:#777;font-size:16px}',
        cardTemplates: [
          {
            Name: 'Meaning',
            Front: '<div>{{Sentence}}</div>{{Audio}}<div class="muted">{{Word}}</div>',
            Back: '{{FrontSide}}<hr id="answer"><div><b>{{Lemma}}</b> <span class="muted">{{POS}}</span></div><div>{{Translation}}</div><div class="muted">{{Definition}}</div><div class="muted">{{Examples}}</div><div class="muted">{{Conjugation}}</div><div class="muted">{{Book}}</div>',
          },
        ],
      })
    }
    await this.invoke('createDeck', { deck: this.settings.deck })
  }

  /** Adds the note, or updates the one carrying the same BookOrbitId. Returns the Anki note id. */
  async upsertNote(note: AnkiNotePayload, audio: Blob | null): Promise<number> {
    if (audio && note.audio) {
      await this.invoke('storeMediaFile', { filename: note.audio.filename, data: await blobToBase64(audio) })
    }
    const fields = { ...note.fields, Audio: audio && note.audio ? note.fields.Audio : '' }
    const found = await this.invoke<number[]>('findNotes', { query: `"note:${ANKI_NOTE_TYPE_NAME}" "BookOrbitId:${note.fields.BookOrbitId}"` })
    if (found.length > 0) {
      await this.invoke('updateNoteFields', { note: { id: found[0], fields } })
      return found[0]!
    }
    return this.invoke<number>('addNote', {
      note: { deckName: this.settings.deck, modelName: ANKI_NOTE_TYPE_NAME, fields, tags: ['bookorbit'], options: { allowDuplicate: false } },
    })
  }
}

async function localNetworkPermission(): Promise<'granted' | 'denied' | 'prompt' | 'unknown'> {
  try {
    const status = await navigator.permissions.query({ name: 'local-network-access' as PermissionName })
    return status.state
  } catch {
    return 'unknown'
  }
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}
