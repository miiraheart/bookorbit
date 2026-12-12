import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BookRequestMediaKind, GoodreadsShelfItem } from '@bookorbit/types'

type ApiFn = (input: RequestInfo | URL, init?: RequestInit & { _isRetry?: boolean }) => Promise<Response>

vi.mock('@/lib/api', () => ({
  api: vi.fn<ApiFn>(),
}))

import { api } from '@/lib/api'
import { addGoodreadsSource, cancelGoodreadsRequests, fetchGoodreadsShelf, removeGoodreadsSource, requestGoodreadsBook } from '../goodreads.api'
import { startGoodreadsReadAlong } from '../readAlong.api'

const mockApi = vi.mocked(api)

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

const book: GoodreadsShelfItem = {
  key: '1234',
  goodreadsId: '1234',
  title: 'La solitude des professeurs est infinie',
  authors: ['Yannick Haenel'],
  rating: null,
  isbn13: '9782073161956',
  coverUrl: 'https://images.gr-assets.com/books/1234.jpg',
  readAt: null,
  shelves: ['to-read'],
  bookIds: [],
}

describe('goodreads api', () => {
  beforeEach(() => {
    mockApi.mockReset()
  })

  it('files the book through the ordinary request route with the Goodreads id as provider', async () => {
    mockApi.mockResolvedValue(jsonResponse({ request: { id: 12, status: 'approved' } }, 201))

    await expect(requestGoodreadsBook(book, 'fr')).resolves.toEqual({ request: { id: 12, status: 'approved' }, subscribed: false })

    const [url, init] = mockApi.mock.calls[0] ?? []
    expect(url).toBe('/api/v1/book-requests')
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toEqual({
      mediaKind: 'ebook',
      title: book.title,
      authors: book.authors,
      isbn13: book.isbn13,
      coverUrl: book.coverUrl,
      language: 'fr',
      providerKey: 'goodreads',
      providerId: '1234',
    })
  })

  it('files a store book no Goodreads match was found for by its title, author and ISBN, with no provider', async () => {
    mockApi.mockResolvedValue(jsonResponse({ request: { id: 13, status: 'pending' } }, 201))

    await requestGoodreadsBook({ ...book, key: 't:0123456789abcdef0123456789abcdef', goodreadsId: null }, 'fr', 'audiobook')

    expect(JSON.parse(String(mockApi.mock.calls[0]?.[1]?.body))).toEqual({
      mediaKind: 'audiobook',
      title: book.title,
      authors: book.authors,
      isbn13: book.isbn13,
      coverUrl: book.coverUrl,
      language: 'fr',
    })
  })

  it('files a series title without its Goodreads series tag, and keeps any other parentheses', async () => {
    mockApi.mockImplementation(() => Promise.resolve(jsonResponse({ request: { id: 7, status: 'pending' } }, 201)))

    for (const title of ['Fifty Shades of Grey (Fifty Shades, #1)', 'Dune (Dune Chronicles #1)', 'Dracula (Movie Tie-In)', '(Un)common Sense']) {
      await requestGoodreadsBook({ ...book, title }, null)
    }

    const titles = mockApi.mock.calls.map(([, init]) => (JSON.parse(String(init?.body)) as { title: string }).title)
    expect(titles).toEqual(['Fifty Shades of Grey', 'Dune', 'Dracula (Movie Tie-In)', '(Un)common Sense'])
  })

  it('asks past the library check when told to', async () => {
    mockApi.mockResolvedValue(jsonResponse({ request: { id: 5, status: 'pending' }, subscribed: false }, 201))

    const outcome = await requestGoodreadsBook(book, null, 'ebook', true)

    expect(JSON.parse(String(mockApi.mock.calls[0]?.[1]?.body))).toMatchObject({ requestAnyway: true })
    expect(outcome).toEqual({ request: { id: 5, status: 'pending' }, subscribed: false })
  })

  it('sends the clean title through the read-along pair route too', async () => {
    const half = (id: number) => ({ request: { id, status: 'approved', selfServe: true }, subscribed: false })
    mockApi.mockResolvedValue(jsonResponse({ ebook: half(1), audiobook: half(2) }, 201))
    const actionable: BookRequestMediaKind[] = ['ebook', 'audiobook']

    await startGoodreadsReadAlong({ ...book, title: 'Fifty Shades of Grey (Fifty Shades, #1)' }, null, { kind: 'pair', actionable })

    expect(mockApi.mock.calls[0]?.[0]).toBe('/api/v1/book-requests/pairs')
    expect(JSON.parse(String(mockApi.mock.calls[0]?.[1]?.body))).toMatchObject({ title: 'Fifty Shades of Grey', selfServe: true })
  })

  it('asks for an audiobook when told to, and an ebook by default', async () => {
    mockApi.mockImplementation(() => Promise.resolve(jsonResponse({ request: { id: 5, status: 'pending' } }, 201)))

    await requestGoodreadsBook(book, null, 'audiobook')
    await requestGoodreadsBook(book, null)

    const kinds = mockApi.mock.calls.map(([, init]) => (JSON.parse(String(init?.body)) as { mediaKind: string }).mediaKind)
    expect(kinds).toEqual(['audiobook', 'ebook'])
  })

  it('leaves the language to the server when the user has no default', async () => {
    mockApi.mockResolvedValue(jsonResponse({ request: { id: 3, status: 'pending' } }, 201))

    await requestGoodreadsBook({ ...book, isbn13: null, coverUrl: null }, null)

    const body = JSON.parse(String(mockApi.mock.calls[0]?.[1]?.body)) as Record<string, unknown>
    expect(body).not.toHaveProperty('language')
    expect(body).not.toHaveProperty('isbn13')
    expect(body).not.toHaveProperty('coverUrl')
  })

  it('asks for one source shelf page with its sort and the trimmed search', async () => {
    mockApi.mockResolvedValue(jsonResponse({ total: 0, items: [] }))

    await fetchGoodreadsShelf({ source: 'list-264', shelf: 'list', sort: 'title', q: '  dune ', offset: 50, limit: 50 })

    expect(mockApi.mock.calls[0]?.[0]).toBe('/api/v1/goodreads/items?source=list-264&shelf=list&sort=title&offset=50&limit=50&q=dune')
  })

  it('follows and unfollows sources through the goodreads routes', async () => {
    mockApi.mockImplementation(() => Promise.resolve(jsonResponse({ sources: [] })))

    await addGoodreadsSource('  https://www.goodreads.com/list/show/264  ')
    await removeGoodreadsSource('list-264')

    expect(mockApi.mock.calls[0]?.[0]).toBe('/api/v1/goodreads/sources')
    expect(JSON.parse(String(mockApi.mock.calls[0]?.[1]?.body))).toEqual({ url: 'https://www.goodreads.com/list/show/264' })
    expect(mockApi.mock.calls[1]?.[0]).toBe('/api/v1/goodreads/sources/list-264')
    expect(mockApi.mock.calls[1]?.[1]?.method).toBe('DELETE')
  })

  it('cancels through BookOrbit’s own bulk cancel route', async () => {
    mockApi.mockResolvedValue(jsonResponse({ updated: [], failed: [] }))

    await cancelGoodreadsRequests([4, 5])

    expect(mockApi.mock.calls[0]?.[0]).toBe('/api/v1/book-requests/cancel')
    expect(JSON.parse(String(mockApi.mock.calls[0]?.[1]?.body))).toEqual({ ids: [4, 5] })
  })
})
