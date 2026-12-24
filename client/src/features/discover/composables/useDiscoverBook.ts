import { computed, ref, shallowRef, watch } from 'vue'
import {
  BOOK_REQUEST_MEDIA_KINDS,
  type BookCard,
  type BookRequestMediaKind,
  type DiscoverBookDetail,
  type DiscoverItem,
  type DiscoverLanguageFilter,
  type MetadataCandidate,
} from '@bookorbit/types'
import { isLiveRequest } from '@/features/goodreads/lib/bulk'
import { ownedFormats } from '@/features/goodreads/lib/copies'
import { titleSeries } from '@/features/goodreads/lib/related'
import { fetchDiscoverBook } from '../api/discover.api'
import { useDiscoverRequest } from './useDiscoverRequest'

/**
 * One book for the in-app sheet, by Goodreads id (or title key). What the page showed of it appears at once;
 * the stored book follows, and the lookup adds the blurb, pages and genres when it has them. A newer id wins
 * over a slower answer.
 */
export function useDiscoverBook(
  goodreadsId: () => string | null,
  lang: () => DiscoverLanguageFilter = () => 'all',
  seed: (key: string | null) => DiscoverItem | null = () => null,
) {
  const detail = shallowRef<DiscoverBookDetail | null>(null)
  const loading = ref(false)
  const failed = ref(false)
  let generation = 0

  /** What the page already showed of the book, until the server's answer is in. */
  const item = computed(() => detail.value?.item ?? seed(goodreadsId()))
  /** The lookup's details, or the stored blurb alone when the lookup has none. */
  const candidate = computed<MetadataCandidate | null>(() => {
    if (detail.value?.candidate) return detail.value.candidate
    const current = item.value
    return current?.description
      ? ({ provider: 'goodreads', providerId: current.key, title: current.title, description: current.description } as MetadataCandidate)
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
    const mine = ++generation
    detail.value = null
    if (!id) return
    loading.value = true
    try {
      const next = await fetchDiscoverBook(id, lang())
      if (mine !== generation) return
      detail.value = next
      failed.value = false
    } catch {
      if (mine === generation) failed.value = true
    } finally {
      if (mine === generation) loading.value = false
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

  watch(goodreadsId, () => void load(), { immediate: true })

  return { detail, item, candidate, cards, libraryCopy, owned, series, loading, failed, requestableKinds, requesting, request, load }
}
