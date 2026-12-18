import { describe, expect, it, vi } from 'vitest'
import type { TtsPosition } from '@bookorbit/types'

const api = vi.hoisted(() => vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(() => Promise.resolve(new Response(null, { status: 204 }))))
vi.mock('@/lib/api', () => ({ api }))

import { savePosition } from './tts.api'

describe('savePosition', () => {
  it('sends only the fields the server accepts: the server stamps the save time itself', async () => {
    const loaded: TtsPosition = { cfi: 'epubcfi(/6/4!/4/2)', chapterIndex: 3, updatedAt: '2026-12-18T10:00:00.000Z' }
    await savePosition(12, loaded)
    const [url, init] = api.mock.calls[0]!
    expect(url).toBe('/api/v1/tts/position/12')
    expect(JSON.parse(String(init?.body))).toEqual({ cfi: 'epubcfi(/6/4!/4/2)', chapterIndex: 3 })
  })

  it('does not take updatedAt in the request type', () => {
    const typeOnly = () =>
      // @ts-expect-error updatedAt is not part of SaveTtsPositionRequest: PUT /tts/position refuses it with 400
      savePosition(12, { cfi: 'epubcfi(/6/4!/4/2)', chapterIndex: 3, updatedAt: '2026-12-18T10:00:00.000Z' })
    expect(typeOnly).toBeTypeOf('function')
  })
})
