import { describe, expect, it } from 'vitest'
import type { MySeriesRow, SeriesFormatChip, SeriesVolumeRow } from '@bookorbit/types'
import { chipTone, filterVolumes, nextPayload, omnibusRange, playlistBooks, volumePayload } from '../lib/timeline'

function chip(state: SeriesFormatChip['state'], bookId: number | null = null): SeriesFormatChip {
  return { state, bookId, requestId: null, requestStatus: null, releaseDate: null, coveredBy: null }
}

function row(id: number, fields: Partial<SeriesVolumeRow> = {}): SeriesVolumeRow {
  return {
    id,
    position: id,
    label: String(id),
    kind: 'main',
    coversFrom: null,
    coversTo: null,
    title: `Book ${id}`,
    coverUrl: null,
    releaseDate: null,
    audioReleaseDate: null,
    narrators: [],
    hardcoverBookId: 100 + id,
    hardcoverSlug: `book-${id}`,
    isbn13: null,
    source: 'hardcover',
    pinned: false,
    hidden: false,
    read: 'unread',
    readSource: null,
    ebook: chip('out'),
    audiobook: chip('out'),
    readAlong: false,
    bookIds: [],
    watchId: null,
    ...fields,
  }
}

describe('series timeline helpers', () => {
  const rows = [
    row(1, { read: 'read', ebook: chip('owned', 11), audiobook: chip('owned', 12), bookIds: [11, 12] }),
    row(2, { ebook: chip('owned', 21), bookIds: [21] }),
    row(3, { kind: 'novella', position: 2.5, label: '2.5' }),
    row(4, { kind: 'omnibus', coversFrom: 1, coversTo: 3, label: '1-3' }),
    row(5, { hidden: true }),
  ]
  const ids = (list: SeriesVolumeRow[]) => list.map((entry) => entry.id)

  it('filters by kind, missing format, unread and format', () => {
    expect(ids(filterVolumes(rows, { scope: 'main', missingOnly: false, unreadOnly: false, format: 'any' }))).toEqual([1, 2, 3])
    expect(ids(filterVolumes(rows, { scope: 'all', missingOnly: false, unreadOnly: false, format: 'any' }))).toEqual([1, 2, 3, 4, 5])
    expect(ids(filterVolumes(rows, { scope: 'main', missingOnly: true, unreadOnly: false, format: 'audiobook' }))).toEqual([2, 3])
    expect(ids(filterVolumes(rows, { scope: 'main', missingOnly: false, unreadOnly: true, format: 'any' }))).toEqual([2, 3])
    expect(ids(filterVolumes(rows, { scope: 'main', missingOnly: false, unreadOnly: false, format: 'ebook' }))).toEqual([1, 2])
  })

  it('builds a request from a volume, asked beside the copy already owned', () => {
    expect(volumePayload(rows[1]!, { name: 'Saga', authors: ['A. Writer'] }, 'en')).toEqual({
      key: 'vol-2',
      title: 'Book 2',
      authors: ['A. Writer'],
      seriesName: 'Saga',
      seriesIndex: 2,
      language: 'en',
      providerKey: 'hardcover',
      providerId: 'book-2',
      targetBookId: 21,
    })
    expect(volumePayload(rows[2]!, { name: 'Saga', authors: [] }, null)).not.toHaveProperty('seriesIndex')
  })

  it('lists the owned books for a playlist from the next unread on, and the missing ones as wanted', () => {
    expect(playlistBooks(rows, 2, 'A. Writer')).toEqual({ bookIds: [21], wanted: [{ title: 'Book 3', author: 'A. Writer', isbn: null }] })
    expect(playlistBooks(rows, null, null).bookIds).toEqual([11, 21])
  })

  it('names an omnibus range and tones each chip', () => {
    expect(omnibusRange(rows[3]!)).toBe('1-3')
    expect(chipTone(chip('owned'))).toContain('success')
    expect(chipTone(chip('out'))).toContain('warning')
    expect(chipTone(chip('announced'))).toContain('muted')
  })

  it('builds the next book of a My series row as a request', () => {
    const mine = {
      seriesId: 1,
      name: 'Saga',
      authors: ['A. Writer'],
      next: { volumeId: 9, position: 4, hardcoverSlug: 'four', isbn13: '978', label: '4', title: 'Four', bookId: null, coverBookId: null, coverUrl: null, releaseDate: null, formats: [] },
    } as unknown as MySeriesRow
    expect(nextPayload(mine, 'fr')).toMatchObject({ key: 'vol-9', title: 'Four', seriesIndex: 4, isbn13: '978', providerId: 'four', language: 'fr' })
    expect(nextPayload({ ...mine, next: null }, null)).toBeNull()
  })
})
