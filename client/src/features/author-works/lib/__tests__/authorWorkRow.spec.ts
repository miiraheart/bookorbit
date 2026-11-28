import { describe, expect, it } from 'vitest'
import { goodreadsWork } from '@/features/goodreads/api/goodreads.api'
import { authorWork } from '../../__tests__/fixtures'
import { hardcoverBookUrl, toShelfRow } from '../authorWorkRow'

describe('toShelfRow', () => {
  it('carries the work as a card row keyed by its Hardcover slug', () => {
    const row = toShelfRow(authorWork({ coverUrl: 'https://assets.hardcover.app/cover.jpg' }))

    expect(row).toMatchObject({
      key: 'the-book-of-elsewhere',
      goodreadsId: null,
      title: 'The Book of Elsewhere',
      authors: ['Keanu Reeves', 'China Miéville'],
      coverUrl: 'https://assets.hardcover.app/cover.jpg',
      bookIds: [],
      providerKey: 'hardcover',
      rating: null,
      isNew: false,
      request: null,
      requests: {},
    })
  })

  it('shows the newest request of either kind', () => {
    const row = toShelfRow(authorWork({ requests: { ebook: { id: 4, status: 'pending' }, audiobook: { id: 9, status: 'searching' } } }))

    expect(row.request).toEqual({ id: 9, status: 'searching' })
  })

  it('files requests under Hardcover and the slug, where a Goodreads row keeps its own provider', () => {
    expect(goodreadsWork(toShelfRow(authorWork()), 'fr')).toMatchObject({ providerKey: 'hardcover', providerId: 'the-book-of-elsewhere', language: 'fr' })
    expect(goodreadsWork({ ...toShelfRow(authorWork()), providerKey: undefined, goodreadsId: '62335' }, null)).toMatchObject({
      providerKey: 'goodreads',
      providerId: '62335',
    })
  })
})

describe('hardcoverBookUrl', () => {
  it('links to the book on Hardcover', () => {
    expect(hardcoverBookUrl('the-scar')).toBe('https://hardcover.app/books/the-scar')
  })
})
