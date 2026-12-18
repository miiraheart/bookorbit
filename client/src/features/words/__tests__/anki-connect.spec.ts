import { describe, expect, it, vi } from 'vitest'
import { AnkiConnectClient, AnkiConnectError, corsConfigLine, explainFetchFailure, isSafari } from '../lib/anki-connect'

const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15'

describe('AnkiConnect error mapping', () => {
  const settings = { url: 'http://127.0.0.1:8765', apiKey: '', deck: 'Words' }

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

  it('updates the note that has the same BookOrbitId instead of adding a second one', async () => {
    const calls: { action: string; params: Record<string, unknown> }[] = []
    const fetchImpl = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>((_url, init) => {
      const body = JSON.parse(String(init?.body)) as { action: string; params: Record<string, unknown> }
      calls.push(body)
      const result = body.action === 'findNotes' ? [42] : null
      return Promise.resolve(new Response(JSON.stringify({ result, error: null })))
    })
    const fields = { BookOrbitId: 'bookorbit-word-7' } as never
    const id = await new AnkiConnectClient(settings, fetchImpl, CHROME).upsertNote(
      { wordId: 7, fields, hash: 'h', audio: null, unchanged: false },
      null,
    )
    expect(id).toBe(42)
    expect(calls.map((c) => c.action)).toEqual(['findNotes', 'updateNoteFields'])
    expect(String(calls[0]!.params.query)).toContain('"BookOrbitId:bookorbit-word-7"')
  })

  it('shows the exact CORS line for this site', () => {
    expect(corsConfigLine('https://bookorbit.example.com')).toBe('"webCorsOriginList": ["http://localhost", "https://bookorbit.example.com"]')
  })
})
