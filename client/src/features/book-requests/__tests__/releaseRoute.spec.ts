import { describe, expect, it } from 'vitest'
import type { DownloadClientSummary } from '@bookorbit/types'
import { canFilterBySource, sendClientFor } from '../releaseRoute'

const CLIENTS: DownloadClientSummary[] = [
  { id: 4, name: 'SABnzbd', color: null, delivery: 'usenet' },
  { id: 2, name: 'qBittorrent', color: null, delivery: 'torrent' },
  { id: 9, name: 'Transmission', color: null, delivery: 'torrent' },
]

describe('sendClientFor', () => {
  it('names the first client of the delivery, the one the server picks', () => {
    expect(sendClientFor('torrent', CLIENTS)).toBe('qBittorrent')
    expect(sendClientFor('usenet', CLIENTS)).toBe('SABnzbd')
  })

  it('names no client for a direct download', () => {
    expect(sendClientFor('file', [{ id: 1, name: 'Fetcher', color: null, delivery: 'file' }])).toBeNull()
  })

  it('names no client when none carries the delivery', () => {
    expect(sendClientFor('usenet', CLIENTS.slice(1))).toBeNull()
  })
})

describe('canFilterBySource', () => {
  it('lets a source with releases filter the list', () => {
    expect(canFilterBySource({ ok: true, count: 3 }, false)).toBe(true)
  })

  it('refuses a source with nothing, a failed one, and any while searching', () => {
    expect(canFilterBySource({ ok: true, count: 0 }, false)).toBe(false)
    expect(canFilterBySource({ ok: false, count: 2 }, false)).toBe(false)
    expect(canFilterBySource({ ok: true, count: 3 }, true)).toBe(false)
  })
})
