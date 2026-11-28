import type { AuthorWorksResult } from '@bookorbit/types'
import { apiJson } from '@/lib/api-json'

/** The works of one author, asked by the author or by a book of theirs. */
export type AuthorWorksSource = { authorId: number } | { bookId: number }

export function fetchAuthorWorks(source: AuthorWorksSource): Promise<AuthorWorksResult> {
  const path = 'authorId' in source ? `/api/v1/authors/${source.authorId}/works` : `/api/v1/books/${source.bookId}/author-works`
  return apiJson<AuthorWorksResult>(path, undefined, 'authorWorks.loadFailed')
}
