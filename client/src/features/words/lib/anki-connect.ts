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
}

type AddressSpace = 'loopback' | 'local'

/**
 * Chrome checks the address space a request declares against the one it reaches and fails it on a
 * mismatch, so AnkiConnect on this Mac is 'loopback' and one on another machine nearby is 'local'.
 */
export function addressSpaceOf(url: string): AddressSpace | undefined {
  let host: string
  try {
    host = new URL(url).hostname.replace(/^\[|\]$/g, '')
  } catch {
    return undefined
  }
  if (host === 'localhost' || host === '::1' || host.startsWith('127.')) return 'loopback'
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(host) || host.endsWith('.local')) return 'local'
  return undefined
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
        ...this.addressSpace(),
      } as RequestInit)
    } catch (error) {
      throw await explainFetchFailure(
        error,
        () => this.probe(),
        () => localNetworkPermission(addressSpaceOf(this.settings.url)),
      )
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
      await this.fetchImpl(this.settings.url, { mode: 'no-cors', signal: AbortSignal.timeout(3000), ...this.addressSpace() } as RequestInit)
      return 'reachable'
    } catch {
      return 'unreachable'
    }
  }

  version(): Promise<number> {
    return this.invoke<number>('version')
  }

  /**
   * Imports a BookOrbit package, the same file the iPhone imports: notes keep their BookOrbit guid, so
   * a word already in the collection is updated, never added twice. AnkiConnect reads the package
   * from Anki's media folder, so it is put there for the import and taken away after.
   */
  async importPackage(apkg: Blob): Promise<void> {
    const filename = `_bookorbit-import-${Date.now()}.apkg`
    await this.invoke('storeMediaFile', { filename, data: await blobToBase64(apkg) })
    try {
      const imported = await this.invoke<boolean>('importPackage', { path: filename })
      if (imported === false) throw new AnkiConnectError('anki-error', 'Anki did not import the package')
    } finally {
      await this.invoke('deleteMediaFile', { filename }).catch(() => undefined)
    }
  }

  private addressSpace(): { targetAddressSpace?: AddressSpace } {
    const space = addressSpaceOf(this.settings.url)
    return space ? { targetAddressSpace: space } : {}
  }
}

/** Chrome names the permission after the address space; older versions used one name for both. */
async function localNetworkPermission(space: AddressSpace | undefined): Promise<'granted' | 'denied' | 'prompt' | 'unknown'> {
  if (!space) return 'unknown'
  for (const name of [space === 'local' ? 'local-network' : 'loopback-network', 'local-network-access']) {
    try {
      return (await navigator.permissions.query({ name: name as PermissionName })).state
    } catch {
      continue
    }
  }
  return 'unknown'
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}
