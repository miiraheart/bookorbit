import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'

const api = vi.hoisted(() => ({
  list: vi.fn<() => Promise<unknown[]>>(() => Promise.resolve([])),
  bookIndex: vi.fn<() => Promise<unknown>>(() => Promise.resolve({ playlists: [], books: {} })),
}))

vi.mock('../lib/playlists-api', () => ({ playlistsApi: api }))

import AddToPlaylistButton from '../components/AddToPlaylistButton.vue'
import { useAddToPlaylist } from '../composables/useAddToPlaylist'

describe('AddToPlaylistButton', () => {
  it('offers the library copy when the book is owned', async () => {
    const { pickerSelection, closePicker } = useAddToPlaylist()
    const wrapper = mount(AddToPlaylistButton, { props: { bookId: 12, wanted: { title: 'Dune', author: 'Frank Herbert', isbn: null } } })

    await wrapper.get('[data-testid="add-to-playlist"]').trigger('click')

    expect(pickerSelection.value).toEqual({ bookIds: [12], wanted: [] })
    closePicker(false)
  })

  it('offers a wanted row when the library has no copy', async () => {
    const { pickerSelection, closePicker } = useAddToPlaylist()
    const wanted = { title: 'Dune', author: 'Frank Herbert', isbn: '9780441013593' }
    const wrapper = mount(AddToPlaylistButton, { props: { bookId: null, wanted } })

    await wrapper.get('[data-testid="add-to-playlist"]').trigger('click')

    expect(pickerSelection.value).toEqual({ bookIds: [], wanted: [wanted] })
    closePicker(false)
  })

  it('shows nothing when there is neither a copy nor a title', () => {
    const wrapper = mount(AddToPlaylistButton, { props: { bookId: null, wanted: null } })

    expect(wrapper.find('[data-testid="add-to-playlist"]').exists()).toBe(false)
  })
})
