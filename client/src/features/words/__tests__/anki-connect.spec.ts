import { describe, expect, it, vi } from 'vitest'
import { addressSpaceOf, AnkiConnectClient, AnkiConnectError, corsConfigLine, explainFetchFailure, isSafari } from '../lib/anki-connect'

const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15'

describe('AnkiConnect error mapping', () => {
  const settings = { url: 'http://127.0.0.1:8765', apiKey: '' }

  it('treats Safari as unsupported without calling Anki', async () => {
    const fetchImpl = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>()
    expect(isSafari(SAFARI)).toBe(true)
    expect(isSafari(CHROME)).toBe(false)
    await expect(new AnkiConnectClient(settings, fetchImpl, SAFARI).version()).rejects.toMatchObject({ failure: 'safari' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('tells not running, CORS and the local network prompt apart', async () => {
    const network = new TypeError('Failed to fetch')
    await expect(
      explainFetchFailure(
        network,
        () => Promise.resolve('unreachable'),
        () => Promise.resolve('granted'),
      ),
    ).resolves.toMatchObject({ failure: 'not-running' })
    await expect(
      explainFetchFailure(
        network,
        () => Promise.resolve('reachable'),
        () => Promise.resolve('unknown'),
      ),
    ).resolves.toMatchObject({ failure: 'cors' })
    await expect(
      explainFetchFailure(
        network,
        () => Promise.resolve('reachable'),
        () => Promise.resolve('prompt'),
      ),
    ).resolves.toMatchObject({ failure: 'local-network' })
  })

  it('reads Anki errors, including a wrong API key', async () => {
    const reply = (body: unknown) =>
      vi.fn<(input: string, init?: RequestInit) => Promise<Response>>(() => Promise.resolve(new Response(JSON.stringify(body))))
    await expect(new AnkiConnectClient(settings, reply({ result: 6, error: null }), CHROME).version()).resolves.toBe(6)
    await expect(
      new AnkiConnectClient(settings, reply({ result: null, error: 'valid api key must be provided' }), CHROME).version(),
    ).rejects.toMatchObject({ failure: 'api-key' })
    await expect(new AnkiConnectClient(settings, reply({ result: null, error: 'deck was not found' }), CHROME).version()).rejects.toMatchObject({
      failure: 'anki-error',
    })
    await expect(new AnkiConnectClient(settings, reply({ nope: 1 }), CHROME).version()).rejects.toBeInstanceOf(AnkiConnectError)
  })

  it('imports a package from the media folder and takes the file away after', async () => {
    const calls: { action: string; params: Record<string, unknown> }[] = []
    const inits: RequestInit[] = []
    const fetchImpl = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>((_url, init) => {
      const body = JSON.parse(String(init?.body)) as { action: string; params: Record<string, unknown> }
      calls.push(body)
      inits.push(init!)
      return Promise.resolve(new Response(JSON.stringify({ result: body.action === 'importPackage' ? true : null, error: null })))
    })
    await new AnkiConnectClient(settings, fetchImpl, CHROME).importPackage(new Blob(['PK']))
    expect(calls.map((c) => c.action)).toEqual(['storeMediaFile', 'importPackage', 'deleteMediaFile'])
    expect(calls[1]!.params.path).toBe(calls[0]!.params.filename)
    expect(calls[0]!.params.data).toBe(btoa('PK'))
    expect((inits[0] as RequestInit & { targetAddressSpace?: string }).targetAddressSpace).toBe('loopback')
  })

  it('takes the file away even when Anki refuses the package', async () => {
    const actions: string[] = []
    const fetchImpl = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>((_url, init) => {
      const { action } = JSON.parse(String(init?.body)) as { action: string }
      actions.push(action)
      const body = action === 'importPackage' ? { result: null, error: 'collection is not available' } : { result: null, error: null }
      return Promise.resolve(new Response(JSON.stringify(body)))
    })
    await expect(new AnkiConnectClient(settings, fetchImpl, CHROME).importPackage(new Blob(['PK']))).rejects.toMatchObject({ failure: 'anki-error' })
    expect(actions).toEqual(['storeMediaFile', 'importPackage', 'deleteMediaFile'])
  })

  it('declares loopback for this Mac and local for a machine nearby, as Chrome checks', () => {
    expect(addressSpaceOf('http://127.0.0.1:8765')).toBe('loopback')
    expect(addressSpaceOf('http://localhost:8765')).toBe('loopback')
    expect(addressSpaceOf('http://192.168.1.20:8765')).toBe('local')
    expect(addressSpaceOf('https://anki.example.org')).toBeUndefined()
  })

  it('shows the exact CORS line for this site', () => {
    expect(corsConfigLine('https://bookorbit.example.com')).toBe('"webCorsOriginList": ["http://localhost", "https://bookorbit.example.com"]')
  })
})
