import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import { BOOK_REQUEST_FORMATS_BY_MEDIA_KIND } from '@bookorbit/types'
import type {
  BookDetail,
  BookRequestAvailability,
  BookRequestItem,
  BookRequestMediaKind,
  BookRequestPage,
  BookRequestStatus,
  BookRequestSubmitResult,
  CreateBookRequestPayload,
  Library,
} from '@bookorbit/types'
import { api } from '@/lib/api'
import { hasReadAlong } from '@/features/book/lib/file-capabilities'
import { useLibraries } from '@/features/library/composables/useLibraries'
import { pairHalfState, type PairHalfState } from '../requestPair'
import { useRequestDestinationDefault } from './useRequestDestinationDefault'
import { submitFailure, type SubmitFailure } from './useRequestSubmission'
import { useBookRequestProgress } from './useBookRequestProgress'

/**
 * What the action knows about the missing format: still being asked, one of the states a search
 * row shows, or this person's last request for it ended in failure and can be made again.
 */
export type MissingFormatState = 'checking' | PairHalfState | 'failed'

/**
 * Where the missing format lands: beside this book in its folder, or in the library that medium is
 * kept in, linked to this book as the same work. Unknown only before there is a book to ask for.
 */
export type MissingFormatDestination = { kind: 'joins'; libraryName: string } | { kind: 'links' } | { kind: 'unknown' }

/**
 * Half of the server's rule for a request aimed at a book: the book's library can take the format
 * only when it keeps one folder per book, is not a download folder and lets that medium in, where
 * an empty format list lets in everything. The other half is that this library is where the medium
 * lands anyway.
 */
export function libraryJoinsMedium(
  library: Pick<Library, 'organizationMode' | 'allowedFormats' | 'linkNewBooksToExistingWorks'>,
  mediaKind: BookRequestMediaKind,
): boolean {
  if (library.organizationMode !== 'book_per_folder' || library.linkNewBooksToExistingWorks) return false
  const allowed = library.allowedFormats.map((format) => format.trim().toLowerCase()).filter(Boolean)
  return allowed.length === 0 || BOOK_REQUEST_FORMATS_BY_MEDIA_KIND[mediaKind].some((format) => allowed.includes(format))
}

/**
 * Asking for the format a book does not have yet, from the book itself.
 *
 * Only an ebook missing its audiobook, or the other way round: those are the two formats one book
 * folder holds together. The request names this book, so the server links the new format to it as
 * the same work, and lands it beside the one already here only when this book's library is where
 * that format is kept.
 */
export function useMissingFormatRequest(book: Ref<BookDetail | null>, enabled: Ref<boolean>) {
  const availability = ref<BookRequestAvailability | null>(null)
  /** This person's own request for the format, read in full so its status and landing library can be shown. */
  const tracked = shallowRef<BookRequestItem | null>(null)
  const checking = ref(false)
  const submitting = ref(false)
  const { libraries, fetchLibraries } = useLibraries()
  const destinationDefaults = useRequestDestinationDefault()
  let generation = 0

  const missing = computed<BookRequestMediaKind | null>(() => {
    if (!book.value) return null
    const files = book.value.files.filter((file) => file.role === 'content' || file.role === 'primary')
    const formats = files.map((file) => file.format?.toLowerCase() ?? '')
    const hasReadable = formats.some((format) => BOOK_REQUEST_FORMATS_BY_MEDIA_KIND.ebook.includes(format))
    // A read-along EPUB carries its narration, so the book already has the audio half.
    const hasAudio = formats.some((format) => BOOK_REQUEST_FORMATS_BY_MEDIA_KIND.audiobook.includes(format)) || files.some(hasReadAlong)
    if (hasReadable && !hasAudio) return 'audiobook'
    if (hasAudio && !hasReadable) return 'ebook'
    return null
  })

  /**
   * Owned only on the server's word that it is certain: a shared ISBN, edition id or link, in this
   * book's language and edition. A linked edition is not enough on its own, since a link joins the
   * French and the English edition of one work alike; the server weighs links with the rest.
   */
  const state = computed<MissingFormatState>(() => {
    if (checking.value && !availability.value) return 'checking'
    const half = pairHalfState(availability.value)
    // A copy she asked for beside the one on the shelf ("Get another copy") is followed until it lands.
    if (half === 'owned' && availability.value?.existingRequestId && availability.value.alreadySubscribed) return 'following'
    return half === 'new' && tracked.value?.status === 'failed' ? 'failed' : half
  })
  const requestId = computed(() => tracked.value?.id ?? availability.value?.existingRequestId ?? null)
  const requestStatus = computed<BookRequestStatus | null>(() => tracked.value?.status ?? availability.value?.existingRequestStatus ?? null)
  const ownedBookId = computed(() => availability.value?.ownedBookId ?? null)
  /** A copy that may be the missing format, shown beside the request action rather than instead of it. */
  const possiblyOwnedBookId = computed(() => (state.value === 'owned' ? null : (availability.value?.possiblyOwnedBookId ?? null)))
  const ownedLibraryName = computed(() => book.value?.linkedBooks?.find((linked) => linked.bookId === ownedBookId.value)?.libraryName ?? null)

  /**
   * A request this person follows says whether it joins this book. Before there is one, the same
   * rule the server applies predicts it: beside this book only when its library can hold the format
   * and is where that medium lands anyway (the instance default, or no default at all); otherwise it
   * lands where the medium is kept and is linked to this book.
   */
  const destination = computed<MissingFormatDestination>(() => {
    const current = book.value
    const mediaKind = missing.value
    if (!current || !mediaKind) return { kind: 'unknown' }
    const request = state.value === 'following' ? tracked.value : null
    if (request) return request.targetBookId === current.id ? { kind: 'joins', libraryName: current.libraryName } : { kind: 'links' }
    const library = libraries.value.find((entry) => entry.id === current.libraryId)
    const kept = destinationDefaults.defaultFor(mediaKind).libraryId
    const landsHere = kept === null || kept === current.libraryId
    return library && landsHere && libraryJoinsMedium(library, mediaKind) ? { kind: 'joins', libraryName: current.libraryName } : { kind: 'links' }
  })

  function workFor(current: BookDetail, mediaKind: BookRequestMediaKind) {
    return {
      title: current.title?.trim() || current.files[0]?.filename || '',
      author: current.authors[0]?.name ?? null,
      isbn13: current.isbn13,
      mediaKind,
    }
  }

  async function readJson<T>(path: string): Promise<T | null> {
    try {
      const res = await api(path)
      return res.ok ? ((await res.json()) as T) : null
    } catch {
      return null
    }
  }

  /** The request this person follows, for its status and where it is filed. */
  async function loadFollowed(asked: number, id: number): Promise<void> {
    const item = await readJson<BookRequestItem>(`/api/v1/book-requests/${id}`)
    if (asked === generation && item) tracked.value = item
  }

  /**
   * A failed request no longer holds a claim on the work, so availability forgets it. This person's
   * own list still has it: the newest failed one for this book is offered again.
   */
  async function loadFailed(asked: number, current: BookDetail, mediaKind: BookRequestMediaKind, title: string): Promise<void> {
    const query = new URLSearchParams({ status: 'failed', mediaKind, q: title, limit: '10', sortBy: 'createdAt', sortDir: 'desc' })
    const page = await readJson<BookRequestPage>(`/api/v1/book-requests?${query.toString()}`)
    if (asked !== generation || !page) return
    const lowerTitle = title.toLowerCase()
    tracked.value =
      page.items.find((item) => item.targetBookId === current.id) ??
      page.items.find((item) => item.targetBookId === null && item.title.trim().toLowerCase() === lowerTitle) ??
      null
  }

  async function check(): Promise<void> {
    const current = book.value
    const mediaKind = missing.value
    availability.value = null
    tracked.value = null
    const asked = ++generation
    if (!current || !mediaKind || !enabled.value) return

    const work = workFor(current, mediaKind)
    if (!work.title) return

    void fetchLibraries()
    void destinationDefaults.load()
    checking.value = true
    try {
      const res = await api('/api/v1/book-requests/availability', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [
            {
              title: work.title,
              mediaKind,
              bookId: current.id,
              ...(current.language ? { language: current.language } : {}),
              ...(work.author ? { author: work.author } : {}),
              ...(work.isbn13 ? { isbn13: work.isbn13 } : {}),
            },
          ],
        }),
      })
      if (asked !== generation || !res.ok) return
      const [first] = (await res.json()) as BookRequestAvailability[]
      availability.value = first ?? null
    } catch {
      // The action still offers the request; the answer only decorates it.
    } finally {
      if (asked === generation) checking.value = false
    }

    if (asked !== generation) return
    const answer = availability.value
    if (answer?.existingRequestId && answer.alreadySubscribed) await loadFollowed(asked, answer.existingRequestId)
    else if (pairHalfState(answer) === 'new') await loadFailed(asked, current, mediaKind, work.title)
  }

  /**
   * Files the request, or joins the one somebody already made. Resolves to the server's answer so
   * the caller can say which happened, or to the refusal body when there was one. `requestAnyway`
   * asks even though a copy on the shelf is, or may be, this format.
   */
  async function request(
    options: { requestAnyway?: boolean } = {},
  ): Promise<{ result: BookRequestSubmitResult | null; failure: SubmitFailure | null }> {
    const current = book.value
    const mediaKind = missing.value
    if (!current || !mediaKind) return { result: null, failure: null }

    const work = workFor(current, mediaKind)
    const payload: CreateBookRequestPayload = {
      title: work.title,
      mediaKind,
      authors: current.authors.map((author) => author.name),
      isbn13: current.isbn13,
      isbn10: current.isbn10,
      seriesName: current.seriesName,
      publishedYear: current.publishedYear,
      // The book on the shelf says what language it is in, and the other format of it should match.
      language: current.language,
      targetBookId: current.id,
      fromBookPage: true,
      ...(options.requestAnyway ? { requestAnyway: true } : {}),
    }

    submitting.value = true
    try {
      const res = await api('/api/v1/book-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) return { result: null, failure: await submitFailure(res) }
      const result = (await res.json()) as BookRequestSubmitResult
      generation++
      checking.value = false
      tracked.value = result.request
      availability.value = {
        ownedBookId: null,
        possiblyOwnedBookId: null,
        existingRequestId: result.request.id,
        existingRequestStatus: result.request.status,
        alreadySubscribed: true,
      }
      return { result, failure: null }
    } catch {
      return { result: null, failure: { code: null, meta: null, message: null } }
    } finally {
      submitting.value = false
    }
  }

  watch([() => book.value?.id, missing, enabled], () => void check(), { immediate: true })

  // The followed request moves on (searching, downloading, filed) without this page asking: read it again on each change.
  useBookRequestProgress().onRequestsChanged(() => {
    const id = tracked.value?.id
    if (id !== undefined && enabled.value) void loadFollowed(generation, id)
  })

  return {
    missing,
    state,
    requestId,
    requestStatus,
    ownedBookId,
    possiblyOwnedBookId,
    ownedLibraryName,
    destination,
    availability,
    submitting,
    check,
    request,
  }
}
