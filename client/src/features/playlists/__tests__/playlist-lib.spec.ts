import { describe, expect, it } from 'vitest'
import type { BookCard, BookFileRef, PlaylistItemView } from '@bookorbit/types'
import { availableFormats, fileFor, resolveFormat } from '../lib/playlist-open'
import { daysBetween, planPace, splitLength } from '../lib/playlist-plan'
import { sortItems } from '../composables/usePlaylistDetail'

const file = (id: number, format: string, extra: Partial<BookFileRef> = {}): BookFileRef => ({ id, format, role: 'content', sizeBytes: 1, ...extra })

function item(overrides: Partial<PlaylistItemView> & { title?: string; files?: BookFileRef[] } = {}): PlaylistItemView {
  const { title = 'Book', files = [], ...rest } = overrides
  return {
    id: 1,
    position: 0,
    bookId: 1,
    format: 'auto',
    label: null,
    note: null,
    dueDate: null,
    addedAt: '2026-01-01T00:00:00Z',
    book: {
      id: 1,
      title,
      authors: ['A'],
      files,
      seriesName: null,
      seriesIndex: null,
      publishedDate: null,
      readingProgress: null,
    } as unknown as BookCard,
    wanted: null,
    durationSeconds: null,
    hasEbook: false,
    hasAudio: false,
    finished: false,
    ...rest,
  }
}

describe('playlist open', () => {
  it('offers a pair first, then the audiobook, then the ebook, and only content files count', () => {
    const book = { files: [file(1, 'epub'), file(2, 'm4b'), file(3, 'jpg', { role: 'cover' })] }

    expect(availableFormats(book)).toEqual(['pair', 'audiobook', 'ebook'])
    expect(resolveFormat(book, 'auto')).toBe('pair')
    expect(resolveFormat(book, 'audiobook')).toBe('audiobook')
    expect(resolveFormat({ files: [file(1, 'epub')] }, 'audiobook')).toBe('ebook')
    expect(fileFor(book, 'audiobook')?.id).toBe(2)
    expect(fileFor(book, 'ebook')?.id).toBe(1)
  })

  it('opens the synced ebook for a pair when there is one', () => {
    const book = { files: [file(1, 'epub'), file(4, 'epub', { mediaOverlay: { ready: true } as never }), file(2, 'mp3')] }

    expect(fileFor(book, 'pair')?.id).toBe(4)
  })
})

describe('playlist plan', () => {
  it('counts whole calendar days', () => {
    expect(daysBetween('2026-12-11', '2026-12-25')).toBe(14)
  })

  it('asks a weekly pace, and minutes a day only when every book left has audio', () => {
    const items = [item({ durationSeconds: 7200 }), item({ durationSeconds: 3600 }), item({ finished: true })]

    expect(planPace(items, '2026-12-25', '2026-12-11')).toEqual({ state: 'running', remaining: 2, daysLeft: 14, perWeek: 1, minutesPerDay: 13 })
    expect(planPace([...items, item()], '2026-12-25', '2026-12-11')).toMatchObject({ minutesPerDay: null, remaining: 3 })
  })

  it('says done, overdue, or nothing without a date', () => {
    expect(planPace([item({ finished: true })], '2026-12-25', '2026-12-11')).toEqual({ state: 'done' })
    expect(planPace([item()], '2026-12-01', '2026-12-11')).toEqual({ state: 'overdue', remaining: 1, daysLate: 10 })
    expect(planPace([item()], null, '2026-12-11')).toEqual({ state: 'none' })
  })

  it('splits a length into hours and minutes', () => {
    expect(splitLength(19_260)).toEqual({ hours: 5, minutes: 21 })
  })
})

describe('playlist sort', () => {
  it('keeps my order for manual and sorts the rest naturally', () => {
    const rows = [
      item({ id: 1, title: 'Book 10', durationSeconds: 50 }),
      item({ id: 2, title: 'Book 9', durationSeconds: null }),
      item({ id: 3, title: 'apple', durationSeconds: 10 }),
    ]

    expect(sortItems(rows, 'manual').map((row) => row.id)).toEqual([1, 2, 3])
    expect(sortItems(rows, 'title').map((row) => row.id)).toEqual([3, 2, 1])
    expect(sortItems(rows, 'length').map((row) => row.id)).toEqual([3, 1, 2])
  })
})
