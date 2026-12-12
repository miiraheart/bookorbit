import { describe, expect, it } from 'vitest'
import type { DownloadClientSummary } from '@bookorbit/types'
import { canFilterBySource, groupFailedSources, sendClientFor, shortReason } from '../releaseRoute'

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

describe('groupFailedSources', () => {
  const row = (name: string, ok: boolean, failure: 'unreachable' | 'unauthorized' | null = null) => ({ name, ok, failure })

  it('folds more than four sources failing the same way into one group', () => {
    const rows = [row('MAM', true), ...['A', 'B', 'C', 'D', 'E'].map((name) => row(name, false, 'unreachable')), row('LST', false, 'unauthorized')]
    const { listed, groups } = groupFailedSources(rows)
    expect(listed.map((item) => item.name)).toEqual(['MAM', 'LST'])
    expect(groups).toEqual([{ failure: 'unreachable', rows: rows.slice(1, 6) }])
  })

  it('lists four or fewer one by one', () => {
    const rows = ['A', 'B', 'C', 'D'].map((name) => row(name, false, 'unreachable'))
    expect(groupFailedSources(rows)).toEqual({ listed: rows, groups: [] })
  })
})

describe('shortReason', () => {
  it('drops the source name the server put in front and shortens a long reason', () => {
    expect(shortReason('C411', 'C411: unexpected markup')).toBe('unexpected markup')
    expect(shortReason('C411', null)).toBeNull()
    expect(shortReason('X', `X: ${'a'.repeat(200)}`)!.length).toBe(92)
  })
})
