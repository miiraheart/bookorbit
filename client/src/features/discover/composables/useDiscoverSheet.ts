import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { DiscoverItem } from '@bookorbit/types'

const BOOK_QUERY = 'book'

/** The request search, filled with a book's title and first author. */
export function searchFor(item: Pick<DiscoverItem, 'title' | 'authors'>) {
  return { name: 'book-requests', query: { tab: 'search', findTitle: item.title, findAuthor: item.authors[0] ?? '' } }
}

/**
 * Where a Discover book opens: a copy known to be on the shelf opens its BookOrbit page; any other
 * opens the in-app sheet, addressed by `?book=<goodreadsId>` so a shared link or a web push opens it
 * too, and the back button closes it. Nothing here leaves the app.
 */
export function useDiscoverSheet() {
  const route = useRoute()
  const router = useRouter()
  let pushed = false

  const openBookId = computed(() => {
    const value = route.query[BOOK_QUERY]
    const id = Array.isArray(value) ? value[0] : value
    return typeof id === 'string' && /^\d{1,20}$/.test(id) ? id : null
  })

  function openBook(goodreadsId: string): void {
    pushed = true
    void router.push({ query: { ...route.query, [BOOK_QUERY]: goodreadsId } })
  }

  /**
   * A copy on the shelf opens its page; a prize winner known only by title and author opens the request
   * search filled with them; any other book opens the sheet.
   */
  function open(item: DiscoverItem): void {
    const bookId = item.bookIds[0]
    if (bookId !== undefined) void router.push({ name: 'book-detail', params: { bookId } })
    else if (!item.matched) void router.push(searchFor(item))
    else openBook(item.goodreadsId ?? item.key)
  }

  /** Back when this page opened the sheet, so history stays clean; otherwise the address simply drops the book. */
  function close(): void {
    if (pushed && window.history.state?.back) {
      pushed = false
      router.back()
      return
    }
    const query = { ...route.query }
    delete query[BOOK_QUERY]
    void router.replace({ query })
  }

  return { openBookId, open, openBook, close }
}
