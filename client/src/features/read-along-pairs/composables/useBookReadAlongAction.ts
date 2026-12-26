import { computed, onScopeDispose, shallowRef, watch, type Ref } from 'vue'
import type { RouteLocationRaw } from 'vue-router'
import { isContentBookFile, Permission, recordMediaKinds, type BookDetail, type ReadAlongPairedAudiobook } from '@bookorbit/types'

import { hasReadAlong } from '@/features/book/lib/file-capabilities'
import { useLibraryPermissions } from '@/features/library/composables/useLibraryPermissions'
import { fetchPairedAudiobooks, onReadAlongPairWrite } from '../api/read-along-pairs.api'
import type { PairTarget } from './usePairCandidates'
import { useReadAlongBookStates } from './useReadAlongBookStates'

/**
 * The one read-along step a book page offers: open the read-along that exists, create the one a
 * pair or a two-format book can make, pair the book with its other format, or nothing at all.
 * `create` without a route is this book's own, which the page opens itself.
 */
export type BookReadAlongStep =
  | { kind: 'open'; to: RouteLocationRaw }
  | { kind: 'create'; to: RouteLocationRaw | null }
  | { kind: 'pair'; audiobookId: number; preselect: PairTarget | null; partner: 'audiobook' | 'ebook' }
  | { kind: 'none' }

function readerRoute(bookId: number, fileId: number): RouteLocationRaw {
  return { name: 'reader', params: { bookId, fileId }, query: { format: 'epub' } }
}

function createRoute(bookId: number): RouteLocationRaw {
  return { name: 'book-detail', params: { bookId }, query: { tab: 'files', readAloud: 'create' } }
}

/**
 * Decides the book page's read-along step. `invite` is the page's own answer to whether this book
 * can make a read-along now. Pairing and the paired audiobooks need the read-along permission; a
 * read-along file the book already holds opens for anyone who can read the book.
 */
export function useBookReadAlongAction(book: Ref<BookDetail>, invite: Ref<boolean>) {
  const states = useReadAlongBookStates()
  const { hasLibraryPermission } = useLibraryPermissions()
  /** Pairing needs edit access to the audiobook's library; the server already leaves other suggestions out. */
  const mayPairIn = (libraryId: number | null | undefined) => hasLibraryPermission(Permission.LibraryGenerateReadAloud, libraryId, 'editor')
  const paired = shallowRef<ReadAlongPairedAudiobook[]>([])
  let generation = 0

  const ownFile = computed(() => book.value.files.find((file) => isContentBookFile(file) && hasReadAlong(file)) ?? null)
  const kinds = computed(() => recordMediaKinds(book.value.files))
  const ebookOnly = computed(() => kinds.value.ebook && !kinds.value.audiobook)
  const audiobookOnly = computed(() => kinds.value.audiobook && !kinds.value.ebook)
  const plainEpub = computed(
    () => book.value.files.find((file) => isContentBookFile(file) && file.format?.toLowerCase() === 'epub' && !hasReadAlong(file)) ?? null,
  )

  async function loadPaired(): Promise<void> {
    const current = ++generation
    paired.value = []
    if (!states.enabled.value || !ebookOnly.value || ownFile.value) return
    try {
      const result = await fetchPairedAudiobooks(book.value.id)
      if (current === generation) paired.value = result.audiobooks
    } catch {
      if (current === generation) paired.value = []
    }
  }

  watch([() => book.value.id, ebookOnly, () => ownFile.value?.id, states.enabled], () => void loadPaired(), { immediate: true })
  onScopeDispose(onReadAlongPairWrite(() => void loadPaired()))

  /** The first present linked edition of this kind that passes `usable`. */
  function linkedOf(mediaKind: 'audiobook' | 'ebook', usable: (libraryId: number) => boolean = () => true): number | null {
    return (
      book.value.linkedBooks?.find((linked) => linked.status === 'present' && linked.mediaKind === mediaKind && usable(linked.libraryId))?.bookId ??
      null
    )
  }

  const step = computed<BookReadAlongStep>(() => {
    const current = book.value
    if (ownFile.value) return { kind: 'open', to: readerRoute(current.id, ownFile.value.id) }

    const ready = paired.value.find((audiobook) => audiobook.readAlongFileId !== null)
    if (ready) return { kind: 'open', to: readerRoute(ready.bookId, ready.readAlongFileId!) }
    const changeable = paired.value.find((audiobook) => audiobook.canEdit)
    if (changeable) return { kind: 'create', to: createRoute(changeable.bookId) }
    if (paired.value.length > 0) return { kind: 'none' }

    if (invite.value) return { kind: 'create', to: null }
    if (!states.enabled.value) return { kind: 'none' }

    const state = states.stateOf(current.id)
    if (state === 'ready' || state === 'paired') return { kind: 'none' }
    const preselect = ebookOnly.value && plainEpub.value ? { ebookBookId: current.id, ebookFileId: plainEpub.value.id } : null
    const suggested = state === 'pairable' ? states.pairTarget(current.id) : null
    if (suggested !== null) return { kind: 'pair', audiobookId: suggested, preselect, partner: ebookOnly.value ? 'audiobook' : 'ebook' }

    const linkedAudiobook = ebookOnly.value && plainEpub.value ? linkedOf('audiobook', mayPairIn) : null
    if (linkedAudiobook !== null) return { kind: 'pair', audiobookId: linkedAudiobook, preselect, partner: 'audiobook' }
    if (audiobookOnly.value && linkedOf('ebook') !== null && mayPairIn(current.libraryId)) {
      return { kind: 'pair', audiobookId: current.id, preselect: null, partner: 'ebook' }
    }
    return { kind: 'none' }
  })

  return { step, reload: loadPaired }
}
