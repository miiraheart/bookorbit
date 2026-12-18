import { describe, expect, it } from 'vitest'

import { canFilterBySource, groupEmptySources, releaseRouteParts, sendAccessibleName, sendTargetFor } from '../releaseRoute'

const t = (key: string, values: Record<string, unknown> = {}) => `${key}${Object.keys(values).length ? JSON.stringify(values) : ''}`

describe('sendTargetFor', () => {
  it('names the client the server will use, and says when there is none or the server did not say', () => {
    expect(sendTargetFor('torrent', { torrent: 'qBittorrent', usenet: null })).toEqual({ kind: 'client', client: 'qBittorrent' })
    expect(sendTargetFor('usenet', { torrent: 'qBittorrent', usenet: null })).toEqual({ kind: 'none' })
    expect(sendTargetFor('torrent', undefined)).toEqual({ kind: 'unknown' })
  })

  it('never depends on a client for a direct download', () => {
    expect(sendTargetFor('file', undefined)).toEqual({ kind: 'direct' })
    expect(sendTargetFor('file', { torrent: null, usenet: null })).toEqual({ kind: 'direct' })
  })
})

describe('sendAccessibleName', () => {
  it('starts with the visible word and names the source and the client', () => {
    const targets = { torrent: 'qBittorrent', usenet: null }

    expect(sendAccessibleName(t, 'C411', 'torrent', targets)).toBe('bookRequests.releases.route.sendTo{"source":"C411","client":"qBittorrent"}')
    expect(sendAccessibleName(t, 'DrunkenSlug', 'usenet', targets)).toBe(
      'bookRequests.releases.route.sendNoClient{"source":"DrunkenSlug","protocol":"bookRequests.releases.protocol.usenet"}',
    )
    expect(sendAccessibleName(t, "Anna's Archive", 'file', targets)).toBe('bookRequests.releases.route.downloadDirect{"source":"Anna\'s Archive"}')
    expect(sendAccessibleName(t, 'C411', 'torrent', undefined)).toBe('bookRequests.releases.route.send{"source":"C411"}')
  })
})

describe('releaseRouteParts', () => {
  it('says where a release came from, over what and into which client, in that order', () => {
    expect(releaseRouteParts(t, { source: 'C411', delivery: 'torrent', client: 'qBittorrent' })).toEqual([
      'C411',
      'bookRequests.releases.protocol.torrent',
      'qBittorrent',
    ])
    expect(releaseRouteParts(t, { source: null, delivery: 'file', client: null })).toEqual([
      'bookRequests.download.source.pasted',
      'bookRequests.releases.protocol.direct',
    ])
  })
})

describe('source strip', () => {
  const row = (id: number, ok: boolean, count: number) => ({ id, ok, count })

  it('lets a source with releases filter the list, once the search is over', () => {
    expect(canFilterBySource(row(1, true, 3), false)).toBe(true)
    expect(canFilterBySource(row(1, true, 3), true)).toBe(false)
    expect(canFilterBySource(row(1, true, 0), false)).toBe(false)
    expect(canFilterBySource(row(1, false, 0), false)).toBe(false)
  })

  it('gathers two or more sources that found nothing, and never a failure', () => {
    const rows = [row(1, true, 2), row(2, true, 0), row(3, false, 0), row(4, true, 0)]

    expect(groupEmptySources(rows, false)).toEqual({ listed: [rows[0], rows[2]], empty: [rows[1], rows[3]] })
    expect(groupEmptySources([row(1, true, 2), row(2, true, 0)], false)).toEqual({ listed: [row(1, true, 2), row(2, true, 0)], empty: [] })
    expect(groupEmptySources(rows, true)).toEqual({ listed: rows, empty: [] })
  })
})
