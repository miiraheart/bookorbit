import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { i18n } from '@/i18n'

const anki = vi.hoisted(() => ({
  send: vi.fn<(target: unknown) => Promise<unknown>>(),
  unsupported: { value: false },
  prefs: { value: { url: '', apiKey: '', deck: 'Mes mots', sendOnSave: false } },
}))
vi.mock('../composables/useAnki', () => ({ useAnki: () => ({ ...anki, unsupported: ref(anki.unsupported.value), prefs: ref(anki.prefs.value) }) }))
const api = vi.hoisted(() => ({
  blob: vi.fn<(path: string) => Promise<Blob | null>>(() => Promise.resolve(null)),
  apkgPath: vi.fn<(...args: unknown[]) => string>(() => '/apkg'),
  csvPath: vi.fn<(...args: unknown[]) => string>(() => '/csv'),
}))
vi.mock('../api/words.api', () => ({ wordsApi: api }))
const toast = vi.hoisted(() => ({ success: vi.fn<(message: string) => void>(), error: vi.fn<(message: string) => void>() }))
vi.mock('vue-sonner', () => ({ toast }))

import WordsExportBar from '../components/WordsExportBar.vue'

function mountBar() {
  return mount(WordsExportBar, { props: { scope: 'book', id: 9 }, global: { plugins: [i18n], stubs: { RouterLink: true } } })
}

describe('Words export bar and Anki', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    anki.unsupported.value = false
  })

  it('sends the whole book to Anki and says how many went and how many were already there', async () => {
    anki.send.mockResolvedValueOnce({ sent: 3, unchanged: 0, failure: null, message: null })
    const wrapper = mountBar()
    await wrapper.get('[data-testid="words-send-anki"]').trigger('click')
    await flushPromises()
    expect(anki.send).toHaveBeenCalledWith({ scope: 'book', id: 9 })
    expect(toast.success).toHaveBeenCalledWith('3 words sent to Anki')
    anki.send.mockResolvedValueOnce({ sent: 0, unchanged: 4, failure: null, message: null })
    await wrapper.get('[data-testid="words-send-anki"]').trigger('click')
    await flushPromises()
    expect(toast.success).toHaveBeenLastCalledWith('Anki already has these words as they are')
  })

  it('names the reason when Anki cannot be reached', async () => {
    anki.send.mockResolvedValueOnce({ sent: 0, unchanged: 0, failure: 'not-running', message: null })
    await mountBar().get('[data-testid="words-send-anki"]').trigger('click')
    await flushPromises()
    expect(toast.error).toHaveBeenCalledWith('Not sent to Anki: Anki is not running, or AnkiConnect is not installed.')
  })

  it('offers no Anki send in Safari, and names the package deck from the Anki settings', async () => {
    anki.unsupported.value = true
    const wrapper = mountBar()
    expect(wrapper.find('[data-testid="words-send-anki"]').exists()).toBe(false)
    await wrapper.get('[data-testid="words-export-apkg"]').trigger('click')
    await flushPromises()
    expect(api.apkgPath).toHaveBeenCalledWith('book', 9, 'Mes mots')
  })
})
