import { ref } from 'vue'

import type { BookRecommendation } from '@bookorbit/types'
import { api } from '@/lib/api'

/** A book outside the library (Goodreads, Discover), known by its title, authors and genres. */
export interface OutsideBook {
  title: string
  authors: string[]
  genres: string[]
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
      recommendations.value = await res.json()
    } catch {
      // recommendations are non-critical, fail silently
    } finally {
      if (mine === generation) loading.value = false
    }
  }

  function fetch(bookId: number) {
    return load(`/api/v1/books/${bookId}/recommendations`)
  }

  function fetchOutside(book: OutsideBook) {
    if (book.genres.length === 0) {
      generation += 1
      recommendations.value = []
      loading.value = false
      return Promise.resolve()
    }
    const query = new URLSearchParams({ title: book.title })
    for (const author of book.authors.slice(0, 10)) query.append('authors', author)
    for (const genre of book.genres.slice(0, 30)) query.append('genres', genre)
    return load(`/api/v1/similar-books?${query}`)
  }

  return { recommendations, loading, fetch, fetchOutside }
}
