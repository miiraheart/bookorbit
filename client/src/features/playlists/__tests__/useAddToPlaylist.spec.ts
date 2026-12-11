import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  addBooks: vi.fn<(id: number, body: unknown) => Promise<{ added: number; skipped: number }>>(),
  create: vi.fn<(fields: { name: string }) => Promise<{ id: number; name: string }>>(),
  list: vi.fn<() => Promise<unknown[]>>(() => Promise.resolve([])),
  bookIndex: vi.fn<() => Promise<unknown>>(() => Promise.resolve({ playlists: [], books: {} })),
}))

vi.mock('../lib/playlists-api', () => ({ playlistsApi: api }))

import { useAddToPlaylist } from '../composables/useAddToPlaylist'

describe('useAddToPlaylist', () => {
  beforeEach(() => {
    api.addBooks.mockReset().mockResolvedValue({ added: 3, skipped: 0 })
    api.create.mockReset().mockResolvedValue({ id: 9, name: 'Saga' })
  })

  it('adds books in the order given, at the position asked', async () => {
    const { addBooks } = useAddToPlaylist()

    await addBooks(4, [30, 10, 20], 'start')

    expect(api.addBooks).toHaveBeenCalledWith(4, { bookIds: [30, 10, 20], at: 'start' })
  })

  it('creates a playlist and fills it in one go, wanted rows included', async () => {
    const { addToNew } = useAddToPlaylist()

    const created = await addToNew('Saga', [1, 2], [{ title: 'Missing', author: null, isbn: null }])

    expect(created.id).toBe(9)
    expect(api.addBooks).toHaveBeenCalledWith(9, { bookIds: [1, 2], wanted: [{ title: 'Missing', author: null, isbn: null }] })
  })

  it('runs the done callback only when the picker closes after a change', () => {
    const { openPicker, closePicker, pickerSelection } = useAddToPlaylist()
    const done = vi.fn<() => void>()

    openPicker([5, 6], done)
    expect(pickerSelection.value).toEqual({ bookIds: [5, 6], wanted: [] })
    closePicker(false)
    expect(done).not.toHaveBeenCalled()

    openPicker([5], done)
    closePicker(true)
    expect(done).toHaveBeenCalledOnce()
    expect(pickerSelection.value).toBeNull()
  })

  it('ignores an empty selection', () => {
    const { openPicker, pickerSelection } = useAddToPlaylist()

    openPicker([])

    expect(pickerSelection.value).toBeNull()
  })
})
