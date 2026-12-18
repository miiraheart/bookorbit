import { enableAutoUnmount, flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { ref } from 'vue'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { activateI18nLocale } from '@/i18n'

import * as pairsApi from '../../api/read-along-pairs.api'
import PairedAudiobookMenu from '../PairedAudiobookMenu.vue'

const allowed = ref(true)
vi.mock('@/features/auth/composables/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => allowed.value, isDemoRestrictedAccount: ref(false) }),
}))
vi.mock('../../api/read-along-pairs.api', () => ({
  fetchPairedAudiobooks: vi.fn<typeof pairsApi.fetchPairedAudiobooks>(),
  onReadAlongPairWrite: vi.fn<typeof pairsApi.onReadAlongPairWrite>(() => () => true),
}))

const api = vi.mocked(pairsApi)

function mountMenu() {
  return mount(PairedAudiobookMenu, { props: { bookId: 2614 }, global: { stubs: { RouterLink: RouterLinkStub } } })
}

enableAutoUnmount(afterEach)

beforeAll(() => {
  activateI18nLocale('en')
})

beforeEach(() => {
  allowed.value = true
  api.fetchPairedAudiobooks.mockReset()
})

describe('PairedAudiobookMenu', () => {
  it('offers the paired audiobook and its read-along', async () => {
    api.fetchPairedAudiobooks.mockResolvedValue({ audiobooks: [{ bookId: 2238, title: 'Circe (Unabridged)', readAlongFileId: 9001, canEdit: true }] })
    const wrapper = mountMenu()
    await flushPromises()
    expect(api.fetchPairedAudiobooks).toHaveBeenCalledWith(2614)
    const [open, readAlong] = wrapper.findAllComponents(RouterLinkStub)
    expect(open!.props('to')).toEqual({ name: 'book-detail', params: { bookId: 2238 } })
    expect(open!.text()).toContain('Circe (Unabridged)')
    expect(readAlong!.props('to')).toEqual({ name: 'reader', params: { bookId: 2238, fileId: 9001 }, query: { format: 'epub' } })
    await wrapper.get('[data-testid="paired-audiobook-open"]').trigger('click')
    expect(wrapper.emitted('navigate')).toHaveLength(1)
  })

  it('shows only the audiobook when no read-along exists yet', async () => {
    api.fetchPairedAudiobooks.mockResolvedValue({ audiobooks: [{ bookId: 2238, title: 'Circe', readAlongFileId: null, canEdit: true }] })
    const wrapper = mountMenu()
    await flushPromises()
    expect(wrapper.find('[data-testid="paired-audiobook-open"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="paired-audiobook-read-along"]').exists()).toBe(false)
  })

  it('renders nothing without a pair, on a failed lookup, or without the permission', async () => {
    api.fetchPairedAudiobooks.mockResolvedValue({ audiobooks: [] })
    const empty = mountMenu()
    await flushPromises()
    expect(empty.html()).not.toContain('paired-audiobook')
    empty.unmount()

    api.fetchPairedAudiobooks.mockRejectedValue(new Error('nope'))
    const failed = mountMenu()
    await flushPromises()
    expect(failed.html()).not.toContain('paired-audiobook')
    expect(api.fetchPairedAudiobooks).toHaveBeenCalledTimes(2)
    failed.unmount()

    allowed.value = false
    api.fetchPairedAudiobooks.mockClear()
    mountMenu()
    await flushPromises()
    expect(api.fetchPairedAudiobooks).not.toHaveBeenCalled()
  })

  it('shares one lookup between parts that show the same ebook at once', async () => {
    api.fetchPairedAudiobooks.mockResolvedValue({ audiobooks: [{ bookId: 2238, title: 'Circe', readAlongFileId: 9001, canEdit: true }] })
    const first = mountMenu()
    const second = mountMenu()
    await flushPromises()

    expect(api.fetchPairedAudiobooks).toHaveBeenCalledTimes(1)
    expect(first.find('[data-testid="paired-audiobook-read-along"]').exists()).toBe(true)
    expect(second.find('[data-testid="paired-audiobook-read-along"]').exists()).toBe(true)
  })

  it('asks again when a part joins a load already shown, so a menu opened later is not stale', async () => {
    api.fetchPairedAudiobooks.mockResolvedValue({ audiobooks: [{ bookId: 2238, title: 'Circe', readAlongFileId: null, canEdit: true }] })
    mountMenu()
    await flushPromises()

    api.fetchPairedAudiobooks.mockResolvedValue({ audiobooks: [{ bookId: 2238, title: 'Circe', readAlongFileId: 9001, canEdit: true }] })
    const later = mountMenu()
    await flushPromises()

    expect(api.fetchPairedAudiobooks).toHaveBeenCalledTimes(2)
    expect(later.find('[data-testid="paired-audiobook-read-along"]').exists()).toBe(true)
  })
})
