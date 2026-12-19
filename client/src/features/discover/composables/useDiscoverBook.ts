import { computed, ref, shallowRef, watch } from 'vue'
import {
  BOOK_REQUEST_MEDIA_KINDS,
  type BookCard,
  type BookRequestMediaKind,
  type DiscoverBookDetail,
  type DiscoverLanguageFilter,
  type MetadataCandidate,
} from '@bookorbit/types'
import { isLiveRequest } from '@/features/goodreads/lib/bulk'
import { ownedFormats } from '@/features/goodreads/lib/copies'
import { titleSeries } from '@/features/goodreads/lib/related'
import { fetchDiscoverBook, fetchDiscoverBookDetails } from '../api/discover.api'
import { useDiscoverRequest } from './useDiscoverRequest'

/**
 * One book for the in-app sheet, by Goodreads id. The stored book always shows; the lookup adds the
 * blurb, pages and genres when it has them. A newer id wins over a slower answer.
 */
export function useDiscoverBook(goodreadsId: () => string | null, lang: () => DiscoverLanguageFilter = () => 'all') {
  const detail = shallowRef<DiscoverBookDetail | null>(null)
  const loading = ref(false)
  /** The details lookup after the stored book is shown. */
  const lookingUp = ref(false)
  const failed = ref(false)
  let generation = 0

  const item = computed(() => detail.value?.item ?? null)
  /** The lookup's details, or the stored blurb alone when the lookup has none. */
  const candidate = computed<MetadataCandidate | null>(() => {
    const current = detail.value
    if (!current) return null
    if (current.candidate) return current.candidate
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
    const mine = ++generation
    // A lookup still running for an earlier book or read is no longer this sheet's.
    lookingUp.value = false
    if (!id) {
      detail.value = null
      return
    }
    loading.value = true
    try {
      const next = await fetchDiscoverBook(id, lang())
      if (mine !== generation) return
      detail.value = next
      failed.value = false
      if (next.detailStatus === 'pending') void lookUp(mine, id)
    } catch {
      if (mine === generation) failed.value = true
    } finally {
      if (mine === generation) loading.value = false
    }
  }

  /** The book shows at once; its details arrive when the lookup (Goodreads, else Google Books or Open Library) answers. */
  async function lookUp(mine: number, id: string): Promise<void> {
    lookingUp.value = true
    try {
      const found = await fetchDiscoverBookDetails(id, lang())
      if (mine === generation && detail.value) detail.value = { ...detail.value, candidate: found.candidate, detailStatus: found.detailStatus }
    } catch {
      if (mine === generation && detail.value) detail.value = { ...detail.value, detailStatus: 'unavailable' }
    } finally {
      if (mine === generation) lookingUp.value = false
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

  return { detail, item, candidate, cards, libraryCopy, owned, series, loading, lookingUp, failed, requestableKinds, requesting, request, load }
}
