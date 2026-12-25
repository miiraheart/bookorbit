import { computed, ref, shallowRef, watch } from 'vue'
import {
  BOOK_REQUEST_MEDIA_KINDS,
  type BookCard,
  type BookRequestMediaKind,
  type DiscoverBookDetail,
  type DiscoverDetailStatus,
  type DiscoverLanguageFilter,
  type MetadataCandidate,
} from '@bookorbit/types'
import { isLiveRequest } from '@/features/goodreads/lib/bulk'
import { ownedFormats } from '@/features/goodreads/lib/copies'
import { titleSeries } from '@/features/goodreads/lib/related'
import { fetchDiscoverBook, fetchDiscoverBookDetails } from '../api/discover.api'
import { useDiscoverRequest } from './useDiscoverRequest'

/** What a lookup has already settled for the book: a reload of the same book keeps it. */
const SETTLED: readonly DiscoverDetailStatus[] = ['cached', 'fetched', 'fallback']

/**
 * One book for the in-app sheet, by Goodreads id. The stored book always shows; the lookup adds the
 * blurb, pages and genres when it has them. A newer id or language wins over a slower answer; a
 * reload of the same book (after a request, or Try again) keeps settled details and never starts a
 * second lookup while one is on its way.
 */
export function useDiscoverBook(goodreadsId: () => string | null, lang: () => DiscoverLanguageFilter = () => 'all') {
  const detail = shallowRef<DiscoverBookDetail | null>(null)
  const loading = ref(false)
  /** The details lookup after the stored book is shown. */
  const lookingUp = ref(false)
  const failed = ref(false)
  /** Where the details stand: the book call's answer, then the lookup's. */
  const detailStatus = ref<DiscoverDetailStatus | null>(null)
  let generation = 0
  let shownKey: string | null = null
  let lookup: { key: string; mine: number } | null = null
  let lookupGeneration = 0

  const item = computed(() => detail.value?.item ?? null)
  /** The lookup's details, or the stored blurb alone when the lookup has none. */
  const candidate = computed<MetadataCandidate | null>(() => {
    const current = detail.value
    if (!current) return null
    if (current.candidate) {
      return current.candidate.description || !current.item.description
        ? current.candidate
        : { ...current.candidate, description: current.item.description ?? undefined }
    }
    return current.item.description
      ? ({
          provider: 'goodreads',
          providerId: current.item.key,
          title: current.item.title,
          description: current.item.description,
        } as MetadataCandidate)
      : null
  })
  const cards = computed<BookCard[]>(() => detail.value?.cards ?? [])
  const libraryCopy = computed(() => cards.value.find((card) => item.value?.bookIds.includes(card.id)) ?? null)
  const owned = computed(() => ownedFormats(cards.value.filter((card) => item.value?.bookIds.includes(card.id))))
  const series = computed(() => {
    const current = item.value
    if (!current) return null
    const fromTitle = titleSeries(current.title)
    const name = fromTitle?.name ?? candidate.value?.seriesName ?? null
    if (!name) return null
    const index = fromTitle ? fromTitle.index : candidate.value?.seriesIndex
    return index != null ? `${name} #${index}` : name
  })

  async function load(): Promise<void> {
    const id = goodreadsId()
    const language = lang()
    const mine = ++generation
    const key = id ? `${id}:${language}` : null
    if (key !== shownKey) {
      // A lookup still running for an earlier book or language is no longer this sheet's.
      lookup = null
      lookingUp.value = false
      detailStatus.value = null
    }
    shownKey = key
    if (!id || !key) {
      detail.value = null
      return
    }
    loading.value = true
    try {
      const next = await fetchDiscoverBook(id, language)
      if (mine !== generation) return
      const previous = detail.value?.item.key === next.item.key ? detail.value : null
      const settled = detailStatus.value !== null && SETTLED.includes(detailStatus.value)
      if (previous && next.detailStatus === 'pending' && (lookup?.key === key || settled)) {
        detail.value = { ...next, candidate: previous.candidate }
      } else {
        detail.value = next
        detailStatus.value = next.detailStatus
      }
      failed.value = false
      if (detailStatus.value === 'pending' && lookup?.key !== key) void lookUp(key, id, language)
    } catch {
      if (mine === generation) failed.value = true
    } finally {
      if (mine === generation) loading.value = false
    }
  }

  /** The book shows at once; its details arrive when the lookup (Goodreads, else Google Books or Open Library) answers. */
  async function lookUp(key: string, id: string, language: DiscoverLanguageFilter): Promise<void> {
    const mine = ++lookupGeneration
    lookup = { key, mine }
    lookingUp.value = true
    const current = () => lookup?.mine === mine && detail.value !== null
    try {
      const found = await fetchDiscoverBookDetails(id, language)
      if (current()) {
        detail.value = { ...detail.value!, candidate: found.candidate }
        detailStatus.value = found.detailStatus
      }
    } catch {
      if (current()) detailStatus.value = 'unavailable'
    } finally {
      if (lookup?.mine === mine) {
        lookup = null
        lookingUp.value = false
      }
    }
  }

  const requests = useDiscoverRequest(load)
  const requestableKinds = computed<BookRequestMediaKind[]>(() => {
    const current = item.value
    if (!current || !requests.canRequest.value || current.bookIds.length > 0) return []
    return BOOK_REQUEST_MEDIA_KINDS.filter((kind) => !isLiveRequest(current.requests[kind]))
  })
  const requesting = ref<BookRequestMediaKind | null>(null)

  async function request(kind: BookRequestMediaKind): Promise<void> {
    if (!item.value || requesting.value) return
    requesting.value = kind
    try {
      await requests.request(item.value, kind)
    } finally {
      requesting.value = null
    }
  }

  watch([goodreadsId, lang], () => void load(), { immediate: true })

  return {
    detail,
    detailStatus,
    item,
    candidate,
    cards,
    libraryCopy,
    owned,
    series,
    loading,
    lookingUp,
    failed,
    requestableKinds,
    requesting,
    request,
    load,
  }
}
