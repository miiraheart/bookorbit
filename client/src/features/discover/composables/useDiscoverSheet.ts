import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { DiscoverItem } from '@bookorbit/types'

const BOOK_QUERY = 'book'
/** A Goodreads id, or the key of a book Discover keeps by title and author only. */
const BOOK_KEY_RE = /^(\d{1,20}|t:[0-9a-f]{32})$/

/** The books opened from a page, so the sheet shows them at once while the rest loads. */
const seen = new Map<string, DiscoverItem>()

export function seenItem(key: string | null): DiscoverItem | null {
  return key ? (seen.get(key) ?? null) : null
}

/** Forgets the books seen, at sign-out, so the next user's sheet never starts from them. */
export function forgetSeenItems(): void {
  seen.clear()
}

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
    return typeof id === 'string' && BOOK_KEY_RE.test(id) ? id : null
  })

  function openBook(goodreadsId: string): void {
    pushed = true
    void router.push({ query: { ...route.query, [BOOK_QUERY]: goodreadsId } })
  }

  /** A copy on the shelf opens its page; any other book opens the sheet, a book known only by title and author too. */
  function open(item: DiscoverItem): void {
    const bookId = item.bookIds[0]
    if (bookId !== undefined) {
      void router.push({ name: 'book-detail', params: { bookId } })
      return
    }
    const key = item.goodreadsId ?? item.key
    seen.set(key, item)
    openBook(key)
  }

  /** Back when this page opened the sheet, so history stays clean; otherwise the address simply drops the book. */
  function close(): void {
    const open = openBookId.value
    if (open) seen.delete(open)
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
