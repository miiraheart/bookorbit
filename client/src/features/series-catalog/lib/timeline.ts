import type { BookRequestMediaKind, BulkRequestItemPayload, MySeriesRow, SeriesFormatChip, SeriesTimeline, SeriesVolumeRow } from '@bookorbit/types'

export type VolumeScope = 'main' | 'all'
export type FormatFilter = BookRequestMediaKind | 'any'

export interface TimelineFilters {
  scope: VolumeScope
  missingOnly: boolean
  unreadOnly: boolean
  format: FormatFilter
}

const HAVE = new Set(['owned', 'covered'])

export function hasFormat(row: SeriesVolumeRow, kind: BookRequestMediaKind): boolean {
  return HAVE.has((kind === 'ebook' ? row.ebook : row.audiobook).state)
}

/** Main books and novellas, which count toward complete. */
export function countsTowardComplete(row: SeriesVolumeRow): boolean {
  return !row.hidden && (row.kind === 'main' || row.kind === 'novella')
}

export function filterVolumes(rows: SeriesVolumeRow[], filters: TimelineFilters): SeriesVolumeRow[] {
  return rows.filter((row) => {
    if (row.hidden && filters.scope === 'main') return false
    if (filters.scope === 'main' && !countsTowardComplete(row)) return false
    if (filters.unreadOnly && row.read === 'read') return false
    if (filters.missingOnly) {
      const kinds: BookRequestMediaKind[] = filters.format === 'any' ? ['ebook', 'audiobook'] : [filters.format]
      if (kinds.every((kind) => hasFormat(row, kind))) return false
    }
    if (!filters.missingOnly && filters.format !== 'any' && !hasFormat(row, filters.format)) return false
    return true
  })
}

/** A chip's colour: green when it is there, blue on its way, amber to act on, grey when not out yet. */
export function chipTone(chip: SeriesFormatChip): string {
  switch (chip.state) {
    case 'owned':
    case 'covered':
      return 'border-success/40 bg-success/10 text-success'
    case 'downloading':
    case 'requested':
      return 'border-info/40 bg-info/10 text-info'
    case 'watching':
      return 'border-primary/40 bg-primary/10 text-primary'
    case 'out':
      return 'border-warning/40 bg-warning/10 text-warning'
    default:
      return 'border-border text-muted-foreground'
  }
}

/** One volume as a request: the work, its series place, and the book on the shelf it is asked for beside. */
export function volumePayload(row: SeriesVolumeRow, timeline: Pick<SeriesTimeline, 'name' | 'authors'>, language: string | null): BulkRequestItemPayload {
  const shelf = row.ebook.bookId ?? row.audiobook.bookId ?? null
  const position = row.position !== null && Number.isInteger(row.position) && row.position >= 0 ? row.position : null
  return {
    key: `vol-${row.id}`,
    title: row.title,
    ...(timeline.authors.length ? { authors: timeline.authors } : {}),
    seriesName: timeline.name,
    ...(position !== null ? { seriesIndex: position } : {}),
    ...(row.isbn13 ? { isbn13: row.isbn13 } : {}),
    ...(row.coverUrl && /^https?:/.test(row.coverUrl) ? { coverUrl: row.coverUrl } : {}),
    ...(language ? { language } : {}),
    ...(row.hardcoverBookId ? { providerKey: 'hardcover', providerId: String(row.hardcoverBookId) } : {}),
    ...(shelf !== null ? { targetBookId: shelf } : {}),
  }
}

/**
 * A series for a playlist, in reading order from the next unread on: the owned books, and the
 * volumes not in the library as wanted rows.
 */
export function playlistBooks(
  rows: SeriesVolumeRow[],
  nextVolumeId: number | null,
  author: string | null,
): { bookIds: number[]; wanted: { title: string; author: string | null; isbn: string | null }[] } {
  const start = Math.max(
    0,
    rows.findIndex((row) => row.id === nextVolumeId),
  )
  const bookIds: number[] = []
  const wanted: { title: string; author: string | null; isbn: string | null }[] = []
  for (const row of rows.slice(start)) {
    if (!countsTowardComplete(row)) continue
    const bookId = row.ebook.bookId ?? row.audiobook.bookId ?? row.bookIds[0] ?? null
    if (bookId === null) wanted.push({ title: row.title, author, isbn: row.isbn13 })
    else if (!bookIds.includes(bookId)) bookIds.push(bookId)
  }
  return { bookIds, wanted: wanted.slice(0, 100) }
}

export function omnibusRange(row: SeriesVolumeRow): string {
  if (row.coversFrom === null || row.coversTo === null) return row.label ?? ''
  return row.coversFrom === row.coversTo ? String(row.coversFrom) : `${row.coversFrom}-${row.coversTo}`
}

export function isGraphicAudio(row: SeriesVolumeRow): boolean {
  return row.narrators.some((name) => /graphic\s*audio|full cast/i.test(name))
}

/** The next book of a "My series" row as a request, the way the timeline asks for it. */
export function nextPayload(row: MySeriesRow, language: string | null): BulkRequestItemPayload | null {
  const next = row.next
  if (!next || next.volumeId <= 0) return null
  const position = next.position !== null && Number.isInteger(next.position) && next.position >= 0 ? next.position : null
  return {
    key: `vol-${next.volumeId}`,
    title: next.title,
    ...(row.authors.length ? { authors: row.authors } : {}),
    seriesName: row.name,
    ...(position !== null ? { seriesIndex: position } : {}),
    ...(next.isbn13 ? { isbn13: next.isbn13 } : {}),
    ...(next.coverUrl && /^https?:/.test(next.coverUrl) ? { coverUrl: next.coverUrl } : {}),
    ...(language ? { language } : {}),
    ...(next.hardcoverBookId ? { providerKey: 'hardcover', providerId: String(next.hardcoverBookId) } : {}),
  }
}

/** A YYYY-MM-DD release day as a date for the formatters, at noon so no time zone moves it to another day. */
export function asDay(day: string): Date {
  return new Date(`${day}T12:00:00`)
}
