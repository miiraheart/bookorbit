import { describe, expect, it } from 'vitest'
import { canRequestItem } from '../lib/discoverItem'
import { uniquePayloads } from '../composables/useDiscoverBulk'
import { discoverItem } from './fixtures'

describe('which Discover books can be asked for', () => {
  const goodreads = discoverItem('1001')
  const apple = discoverItem('t:abc', { goodreadsId: null, matched: false, providerKey: null, isbn13: '9782017349563' })
  const winner = discoverItem('t:def', { goodreadsId: null, matched: false, providerKey: null, isbn13: null })

  it('asks for a Goodreads book, or a store book by its ISBN; a winner known by title only is searched for instead', () => {
    expect([goodreads, apple, winner].map(canRequestItem)).toEqual([true, true, false])
  })

  it('leaves a title-only winner out of "select all on this page"', () => {
    const keys = uniquePayloads([goodreads, apple, winner, goodreads], (item) => ({ key: item.key, title: item.title })).map((payload) => payload.key)
    expect(keys).toEqual(['1001', 't:abc'])
  })
})
