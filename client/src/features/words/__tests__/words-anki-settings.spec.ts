import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { i18n } from '@/i18n'

const anki = vi.hoisted(() => ({ test: vi.fn<() => Promise<number>>() }))
const prefs = { url: 'http://127.0.0.1:8765', apiKey: '', deck: 'BookOrbit Words', sendOnSave: false }
vi.mock('../composables/useAnki', () => ({ useAnki: () => ({ test: anki.test, unsupported: ref(false), prefs: ref(prefs) }) }))

import WordsAnkiSettings from '../views/WordsAnkiSettings.vue'
import { AnkiConnectError } from '../lib/anki-connect'

describe('Words and Anki settings', () => {
  it('tests the connection and names the reason it failed, with the CORS line for this site', async () => {
    anki.test.mockResolvedValueOnce(6).mockRejectedValueOnce(new AnkiConnectError('cors', 'blocked'))
    const wrapper = mount(WordsAnkiSettings, { global: { plugins: [i18n] } })
    expect(wrapper.get('[data-testid="anki-cors-line"]').text()).toContain(window.location.origin)
    await wrapper.get('[data-testid="anki-test"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="anki-test-result"]').text()).toBe('Connected to AnkiConnect version 6')
    await wrapper.get('[data-testid="anki-test"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="anki-test-result"]').text()).toBe(
      'Anki is running but does not allow this site yet. Add the line below to its config.',
    )
  })
})
