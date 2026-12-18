import { computed, ref, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import {
  canonicalSeriesIndex,
  SERIES_READ_FIRST,
  type BookCard,
  type SeriesDetail,
  type SeriesIndex,
  type SeriesReadingMarker,
} from '@bookorbit/types'

import { setSeriesReadingOrder } from '../api/series'
import { canMoveInReadingOrder } from '../lib/reading-order'

/** Where a book goes in the reader's own order: back in series order, first, or after a position. */
export type ReadingOrderChoice = 'series' | 'first' | 'after'

/**
 * The reader's own order on the series page: the note each card carries ("You are here", "Next",
 * "Read after book 10") and the sheet that moves a book, which saves for this reader only.
 */
export function useSeriesReadingOrder(seriesId: Ref<number | null>, seriesInfo: Ref<SeriesDetail | null>, onSaved: () => void) {
  const { t } = useI18n()

  const state = computed(() => seriesInfo.value?.readingOrder ?? null)
  const movedAfter = computed(() => new Map((state.value?.moves ?? []).map((move) => [canonicalSeriesIndex(move.position), move.readAfter])))

  function placementOf(book: Pick<BookCard, 'seriesIndex'>): { choice: ReadingOrderChoice; after: SeriesIndex | null } {
    const position = canonicalSeriesIndex(book.seriesIndex)
    if (position === null || !movedAfter.value.has(position)) return { choice: 'series', after: null }
    const after = movedAfter.value.get(position) ?? null
    return after === null ? { choice: 'first', after: null } : { choice: 'after', after }
  }

  /** Every copy of a numbered book carries its marker; a book with no number is matched on itself. */
  function isMarked(book: BookCard, marker: SeriesReadingMarker | null | undefined): boolean {
    if (!marker) return false
    const position = canonicalSeriesIndex(book.seriesIndex)
    return marker.position !== null ? position === marker.position && canMoveInReadingOrder(book) : book.id === marker.bookId
  }

  function noteFor(book: BookCard): string | null {
    const parts: string[] = []
    if (isMarked(book, state.value?.here)) parts.push(t('series.readingOrder.here'))
    if (isMarked(book, state.value?.next)) parts.push(t('series.readingOrder.next'))
    const placement = placementOf(book)
    if (placement.choice === 'first') parts.push(t('series.readingOrder.readFirstNote'))
    if (placement.choice === 'after') parts.push(t('series.readingOrder.readAfterNote', { position: placement.after }))
    return parts.length > 0 ? parts.join(' · ') : null
  }

  function notesFor(books: readonly BookCard[]): Map<number, string> {
    const notes = new Map<number, string>()
    for (const book of books) {
      const note = noteFor(book)
      if (note) notes.set(book.id, note)
    }
    return notes
  }

  const target = ref<BookCard | null>(null)
  const sheetOpen = ref(false)
  const saving = ref(false)
  const saveError = ref<string | null>(null)
  const targetPlacement = computed(() => (target.value ? placementOf(target.value) : { choice: 'series' as const, after: null }))

  function openFor(book: BookCard) {
    if (!canMoveInReadingOrder(book)) return
    target.value = book
    saveError.value = null
    sheetOpen.value = true
  }

  function setSheetOpen(open: boolean) {
    sheetOpen.value = open
  }

  async function save(choice: ReadingOrderChoice, after: string) {
    const position = target.value?.seriesIndex
    if (seriesId.value === null || position == null) return
    saving.value = true
    saveError.value = null
    try {
      await setSeriesReadingOrder(seriesId.value, {
        position,
        readAfter: choice === 'series' ? null : choice === 'first' ? SERIES_READ_FIRST : after.trim(),
      })
      sheetOpen.value = false
      toast.success(t('series.readingOrder.saved'))
      onSaved()
    } catch {
      saveError.value = t('series.readingOrder.saveFailed')
    } finally {
      saving.value = false
    }
  }

  const moves = computed(() => state.value?.moves ?? [])

  return { notesFor, moves, target, targetPlacement, sheetOpen, saving, saveError, openFor, setSheetOpen, save }
}
