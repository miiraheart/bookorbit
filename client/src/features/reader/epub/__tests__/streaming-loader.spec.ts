import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api, setAccessToken, setOnAuthFailure } from '@/lib/api'

// @ts-expect-error public Foliate asset has no TypeScript declarations.
import { makeStreamingLoader } from '../../../../../public/assets/foliate/streaming-loader.js'

describe('makeStreamingLoader auth integration', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    setAccessToken(null)
    setOnAuthFailure(() => {})
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    setAccessToken(null)
    vi.restoreAllMocks()
  })

  it('uses the supplied api fetcher so expired EPUB file requests refresh and retry', async () => {
    const calls: { url: string; auth: string | null }[] = []
    const chapterUrl = '/api/v1/epub/42/file/text/chapter%201.xhtml?fileId=9'
    const fetchMock = vi.fn<typeof fetch>((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const headers = new Headers(init?.headers)
      calls.push({ url, auth: headers.get('Authorization') })

      if (url === '/api/v1/auth/refresh') {
        return Promise.resolve(new Response(JSON.stringify({ accessToken: 'fresh-token' }), { status: 200 }))
      }

      if (url === chapterUrl && headers.get('Authorization') === 'Bearer stale-token') {
        return Promise.resolve(new Response('', { status: 401 }))
      }

      if (url === chapterUrl && headers.get('Authorization') === 'Bearer fresh-token') {
        return Promise.resolve(new Response('<html>chapter</html>', { status: 200 }))
      }

      return Promise.resolve(new Response('', { status: 500 }))
    })
    globalThis.fetch = fetchMock as never
    setAccessToken('stale-token')

    const loader = makeStreamingLoader(42, '/api/v1/epub', { manifest: [{ href: 'text/chapter 1.xhtml', size: 20 }] }, api, null, 9)

    await expect(loader.loadText('text/chapter 1.xhtml')).resolves.toBe('<html>chapter</html>')
    expect(calls).toEqual([
      { url: chapterUrl, auth: 'Bearer stale-token' },
      { url: '/api/v1/auth/refresh', auth: 'Bearer stale-token' },
      { url: chapterUrl, auth: 'Bearer fresh-token' },
    ])
  })

  it('supports the legacy static token argument for already-cached app bundles', async () => {
    const calls: { url: string; auth: string | null }[] = []
    const chapterUrl = '/api/v1/epub/42/file/text/chapter%201.xhtml?fileId=9'
    const fetchMock = vi.fn<typeof fetch>((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const headers = new Headers(init?.headers)
      calls.push({ url, auth: headers.get('Authorization') })
      return Promise.resolve(new Response('<html>chapter</html>', { status: 200 }))
    })
    globalThis.fetch = fetchMock as never

    const loader = makeStreamingLoader(42, '/api/v1/epub', { manifest: [{ href: 'text/chapter 1.xhtml', size: 20 }] }, 'legacy-token', null, 9)

    await expect(loader.loadText('text/chapter 1.xhtml')).resolves.toBe('<html>chapter</html>')
    expect(calls).toEqual([{ url: chapterUrl, auth: 'Bearer legacy-token' }])
  })
})

describe('makeStreamingLoader narration URLs', () => {
  it('points narration at the range route, each path segment encoded once, without a media fragment', () => {
    const prepareMedia = vi.fn<() => Promise<void>>(async () => {})
    const recoverMedia = vi.fn<() => Promise<void>>(async () => {})
    const loader = makeStreamingLoader(42, '/api/v1/epub', { manifest: [] }, fetch, 'EPUB', 9, { prepareMedia, recoverMedia })
    expect(loader.getMediaUrl('audio/chapter 1 100%+é?.mp4')).toBe(
      '/api/v1/epub/42/media-overlay/file/audio/chapter%201%20100%25%2B%C3%A9%3F.mp4?fileId=9',
    )
    expect(loader.getMediaUrl('audio/a.mp4#t=3')).toBe('/api/v1/epub/42/media-overlay/file/audio/a.mp4?fileId=9')
    expect(loader.getMediaUrl('')).toBeNull()
    expect(loader.prepareMedia).toBe(prepareMedia)
    expect(loader.recoverMedia).toBe(recoverMedia)
  })

  it('warms a narration file by asking for its first bytes through the signed-in fetcher', async () => {
    const calls: { url: string; range: string | null; signal: AbortSignal | null | undefined }[] = []
    const fetchFile = vi.fn<typeof fetch>(async (input, init) => {
      calls.push({ url: String(input), range: new Headers(init?.headers).get('Range'), signal: init?.signal })
      return new Response('x', { status: 206 })
    })
    const loader = makeStreamingLoader(42, '/api/v1/epub', { manifest: [] }, fetchFile, null, 9)
    const controller = new AbortController()
    await loader.warmMedia('audio/a.mp4', controller.signal)
    expect(calls).toEqual([{ url: '/api/v1/epub/42/media-overlay/file/audio/a.mp4?fileId=9', range: 'bytes=0-65535', signal: controller.signal }])
  })
})
