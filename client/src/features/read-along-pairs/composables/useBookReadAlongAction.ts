import { computed, type Ref } from 'vue'
import type { RouteLocationRaw } from 'vue-router'
import { isContentBookFile, Permission, recordMediaKinds, type ReadAlongBookState } from '@bookorbit/types'

import { hasReadAlong } from '@/features/book/lib/file-capabilities'
import { useLibraryPermissions } from '@/features/library/composables/useLibraryPermissions'
import type { ReadAlongRecord, ReadAlongSubject } from '../lib/read-along-subject'
import { usePairedAudiobooks } from './usePairedAudiobooks'
import type { PairTarget } from './usePairCandidates'
import { useReadAlongBookStates } from './useReadAlongBookStates'

/**
 * The one read-along step a book offers: open the read-along that exists, create the one a pair or
 * a two-format record can make, pair the ebook with its audiobook, or nothing at all.
 */
export type BookReadAlongStep =
  | { kind: 'open'; to: RouteLocationRaw }
  | { kind: 'create'; to: RouteLocationRaw }
  | { kind: 'pair'; audiobookId: number; preselect: PairTarget | null; partner: 'audiobook' | 'ebook' }
  | { kind: 'none' }

export function readAlongReaderRoute(bookId: number, fileId: number): RouteLocationRaw {
  return { name: 'reader', params: { bookId, fileId }, query: { format: 'epub' } }
}

export function readAlongCreateRoute(bookId: number): RouteLocationRaw {
  return { name: 'book-detail', params: { bookId }, query: { tab: 'files', readAloud: 'create' } }
}

function held(record: ReadAlongRecord | null): record is ReadAlongRecord {
  return record !== null && record.fromLink !== true
}

function plainEpubOf(record: ReadAlongRecord) {
  return record.files.find((file) => isContentBookFile(file) && file.format?.toLowerCase() === 'epub' && !hasReadAlong(file)) ?? null
}

/**
 * Decides the read-along step of a subject. `inviteBookId` is the record that can make a
 * read-along now, if any. Pairing and the paired audiobooks need the read-along right; a read-along
 * file a record already holds opens for anyone who can read the book.
 */
export function useBookReadAlongAction(subject: Ref<ReadAlongSubject>, inviteBookId: Ref<number | null>) {
  const states = useReadAlongBookStates()
  const { hasLibraryPermission } = useLibraryPermissions()
  /** Pairing needs edit access to the audiobook's library; the server already leaves other suggestions out. */
  const mayPairIn = (libraryId: number | null | undefined) => hasLibraryPermission(Permission.LibraryGenerateReadAloud, libraryId, 'editor')

  /** The records this view holds with their files, the ebook's first. */
  const records = computed(() => {
    const { ebook, audio } = subject.value
    return [ebook, audio].filter((record, index, all): record is ReadAlongRecord => held(record) && all.indexOf(record) === index)
  })
  const own = computed(() => {
    for (const record of records.value) {
      const file = record.files.find((entry) => isContentBookFile(entry) && hasReadAlong(entry))
      if (file) return { bookId: record.id, fileId: file.id }
    }
    return null
  })
  /** An ebook record holding no audio of its own reads along through the audiobooks paired with it. */
  const ebookOnly = computed(() => {
    const ebook = subject.value.ebook
    return held(ebook) && !recordMediaKinds(ebook.files).audiobook ? ebook : null
  })
  const preselect = computed<PairTarget | null>(() => {
    const ebook = ebookOnly.value
    const file = ebook ? plainEpubOf(ebook) : null
    return ebook && file ? { ebookBookId: ebook.id, ebookFileId: file.id } : null
  })

  const {
    audiobooks: paired,
    settled,
    reload,
  } = usePairedAudiobooks(() => (states.enabled.value && ebookOnly.value && !own.value ? ebookOnly.value.id : null))

  function stateOfRecords(): { state: ReadAlongBookState; record: ReadAlongRecord } | null {
    for (const record of records.value) {
      const state = states.stateOf(record.id)
      if (state) return { state, record }
    }
    return null
  }

  /** A pair with an audiobook in another record: the row's audiobook copy, or else a linked edition the person may change. */
  function otherAudiobook(): number | null {
    const audio = subject.value.audio
    if (held(audio)) return audio !== subject.value.ebook && mayPairIn(audio.libraryId) ? audio.id : null
    return subject.value.linked.find((linked) => linked.mediaKind === 'audiobook' && mayPairIn(linked.libraryId))?.bookId ?? null
  }

  const step = computed<BookReadAlongStep>(() => {
    if (own.value) return { kind: 'open', to: readAlongReaderRoute(own.value.bookId, own.value.fileId) }
    if (!settled.value) return { kind: 'none' }

    const ready = paired.value.find((audiobook) => audiobook.readAlongFileId !== null)
    if (ready) return { kind: 'open', to: readAlongReaderRoute(ready.bookId, ready.readAlongFileId!) }
    const changeable = paired.value.find((audiobook) => audiobook.canEdit)
    if (changeable) return { kind: 'create', to: readAlongCreateRoute(changeable.bookId) }
    if (paired.value.length > 0) return { kind: 'none' }

    if (inviteBookId.value !== null) return { kind: 'create', to: readAlongCreateRoute(inviteBookId.value) }
    if (!states.enabled.value) return { kind: 'none' }

    const known = stateOfRecords()
    if (known && known.state !== 'pairable') return { kind: 'none' }
    const suggested = known ? states.pairTarget(known.record.id) : null
    if (known && suggested !== null) {
      const partner = recordMediaKinds(known.record.files).audiobook ? 'ebook' : 'audiobook'
      return { kind: 'pair', audiobookId: suggested, preselect: preselect.value, partner }
    }

    const audiobook = preselect.value ? otherAudiobook() : null
    if (audiobook !== null) return { kind: 'pair', audiobookId: audiobook, preselect: preselect.value, partner: 'audiobook' }
    const { ebook, audio } = subject.value
    if (held(audio) && ebook !== null && ebook !== audio && !recordMediaKinds(audio.files).ebook && mayPairIn(audio.libraryId)) {
      return { kind: 'pair', audiobookId: audio.id, preselect: preselect.value, partner: 'ebook' }
    }
    return { kind: 'none' }
  })

  /** The record whose read-along state is worth showing when there is no step to take; "Pair" without a step would promise one. */
  const stateRecord = computed(() => {
    if (step.value.kind !== 'none' || !settled.value) return null
    const known = stateOfRecords()
    return known && known.state !== 'pairable' ? known.record : null
  })

  return { step, stateRecord, reload }
}
