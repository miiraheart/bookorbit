import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = join(process.cwd(), 'src')

function source(path: string): string {
  return readFileSync(join(SRC, path), 'utf8')
}

/**
 * Fork rule: the four surfaces that show one book offer the same read-along step, from one part.
 * A Goodreads book and the Discover sheet both get it through the shared cover column, so the
 * guard checks that column and that both of them hand it the row's copies.
 */
describe('read-along on the book surfaces', () => {
  it.each([
    'features/book/components/detail/tabs/DetailsTab.vue',
    'features/book/components/BookQuickView.vue',
    'features/goodreads/components/detail/GoodreadsDetailCover.vue',
    'features/goodreads/components/GoodreadsCopyActions.vue',
  ])('%s mounts the shared read-along action', (path) => {
    const text = source(path)
    expect(text).toContain("import BookReadAlongAction from '@/features/read-along-pairs/components/BookReadAlongAction.vue'")
    expect(text).toMatch(/<BookReadAlongAction\b/)
  })

  it.each(['features/goodreads/views/GoodreadsDetailView.vue', 'features/discover/components/DiscoverBookSheet.vue'])(
    '%s gives the shared cover column the row copies',
    (path) => {
      expect(source(path)).toMatch(/<GoodreadsDetailCover[^>]*:cards="cards"/)
    },
  )

  it('keeps no second read-along action for Goodreads copies', () => {
    expect(source('features/goodreads/components/GoodreadsCopyActions.vue')).not.toContain('GoodreadsReadAlongAction')
  })
})
