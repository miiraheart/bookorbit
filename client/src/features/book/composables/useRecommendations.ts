import { ref } from 'vue'

import type { BookRecommendation } from '@bookorbit/types'
import { api } from '@/lib/api'

/** A book outside the library (Goodreads, Discover), known by its title, authors and genres. */
export interface OutsideBook {
  title: string
  authors: string[]
  genres: string[]
}

/** What `GET /similar-books` accepts, as its DTO sets it: longer values are cut, empty ones dropped. */
const OUTSIDE_LIMITS = { title: 500, author: 200, authors: 10, genre: 100, genres: 30 } as const

function tidy(values: readonly string[], length: number, count: number): string[] {
  return values
    .map((value) => value.trim().slice(0, length))
    .filter(Boolean)
    .slice(0, count)
}

/** Library books like a library book, or like a book outside the library. A newer ask wins over a slower answer. */
export function useRecommendations() {
  const recommendations = ref<BookRecommendation[]>([])
  const loading = ref(false)
  let generation = 0

  async function load(url: string) {
    const mine = ++generation
    loading.value = true
    recommendations.value = []
    try {
      const res = await api(url)
      if (!res.ok || mine !== generation) return
      const data = (await res.json()) as BookRecommendation[]
      if (mine !== generation) return
      recommendations.value = data
    } catch {
      // recommendations are non-critical, fail silently
    } finally {
      if (mine === generation) loading.value = false
    }
  }

  function fetch(bookId: number) {
    return load(`/api/v1/books/${bookId}/recommendations`)
  }

  /** Drops any answer still coming and shows nothing. */
  function clear() {
    generation += 1
    recommendations.value = []
    loading.value = false
  }

  function fetchOutside(book: OutsideBook) {
    const title = book.title.trim().slice(0, OUTSIDE_LIMITS.title)
    const authors = tidy(book.authors, OUTSIDE_LIMITS.author, OUTSIDE_LIMITS.authors)
    const genres = tidy(book.genres, OUTSIDE_LIMITS.genre, OUTSIDE_LIMITS.genres)
    if (!title || genres.length === 0) {
      clear()
      return Promise.resolve()
    }
    const query = new URLSearchParams({ title })
    for (const author of authors) query.append('authors', author)
    for (const genre of genres) query.append('genres', genre)
    return load(`/api/v1/similar-books?${query}`)
  }

  return { recommendations, loading, fetch, fetchOutside, clear }
}
