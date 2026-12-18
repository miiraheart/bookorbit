import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, h, nextTick } from 'vue'
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import type { Word, WordLookupResult } from '@bookorbit/types'

const apiMock = vi.hoisted(() => vi.fn<(path: string, init?: RequestInit) => Promise<Response>>())
vi.mock('@/lib/api', () => ({ api: apiMock }))
const toastMock = vi.hoisted(() => ({ success: vi.fn<(...a: unknown[]) => void>(), error: vi.fn<(...a: unknown[]) => void>() }))
vi.mock('vue-sonner', () => ({ toast: toastMock }))
const managesSettings = vi.hoisted(() => ({ value: true }))
vi.mock('@/features/auth/composables/usePermissions', () => ({ usePermissions: () => ({ hasPermission: () => managesSettings.value }) }))

const ankiMock = vi.hoisted(() => ({ send: vi.fn<(target: { ids: number[] }) => Promise<unknown>>(), sendOnSave: { value: false } }))
vi.mock('../composables/useAnki', () => ({ useAnki: () => ({ send: ankiMock.send, prefs: { value: { sendOnSave: ankiMock.sendOnSave.value } } }) }))

import { useWordPopup, type WordPopupController } from '../composables/useWordPopup'
import WordPopupBody from '../components/WordPopupBody.vue'

const LOOKUP: WordLookupResult = {
  word: 'chuchotait',
  lemma: 'chuchoter',
  pos: 'v',
  verbForms: [{ mood: 'Indicatif', tense: 'Imparfait', person: 'il/elle' }],
  translations: [
    { text: 'whispered', count: 227, pos: null },
    { text: 'murmured', count: 12, pos: null },
  ],
  examples: [{ source: 'Elle <em>chuchotait</em> à son fils.', target: 'She <em>whispered</em> to her son.' }],
  phrase: false,
  conjugation: { infinitive: 'chuchoter', tenses: [{ mood: 'Indicatif', tense: 'Imparfait', forms: ['il/elle chuchotait'] }] },
  alsoVerb: null,
  provider: { state: 'ok', retryAt: null },
  cached: false,
}

const SAVED: Word = {
  id: 7,
  language: 'fr',
  lemma: 'chuchoter',
  pos: 'v',
  status: 'new',
  translations: ['whispered', 'murmured'],
  notes: null,
  definition: null,
  occurrences: [],
  occurrenceCount: 0,
  createdAt: '2026-12-11T10:00:00.000Z',
  updatedAt: '2026-12-11T10:00:00.000Z',
}

function respond(body: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }))
}

function route(path: string, init?: RequestInit) {
  if (path.endsWith('/words/info')) return respond({ aiEnabled: true, provider: LOOKUP.provider })
  if (path.endsWith('/words/lookup')) return respond(LOOKUP)
  if (path.endsWith('/words/ai')) return respond({ kind: 'define', text: 'Parler à voix basse.', cached: false })
  if (path.endsWith('/words') && init?.method === 'POST') return respond(SAVED)
  if (path.includes('/words/sessions/active')) return respond({ session: null })
  return respond({}, 404)
}

function setup() {
  const saveHighlight = vi.fn<(data: { cfi: string; color: string; note: string }) => Promise<number | null>>(() => Promise.resolve(55))
  const removeHighlight = vi.fn<(id: number) => Promise<void>>(() => Promise.resolve())
  let popup!: WordPopupController
  mount(
    defineComponent({
      setup() {
        popup = useWordPopup({
          bookId: 6498,
          fileId: 24283,
          hasNarration: () => true,
          chapterTitle: () => 'Chapitre 3',
          saveHighlight,
          removeHighlight,
        })
        return () => h('div')
      },
    }),
  )
  return { popup, saveHighlight, removeHighlight }
}

function sentenceRange(): Range {
  const doc = new DOMParser().parseFromString('<html><body><p><span id="s2">Elle chuchotait des mots.</span></p></body></html>', 'text/html')
  const text = doc.getElementById('s2')!.firstChild!
  const range = doc.createRange()
  range.setStart(text, 5)
  range.setEnd(text, 15)
  return range
}

describe('word popup', () => {
  beforeEach(() => {
    apiMock.mockReset()
    apiMock.mockImplementation(route)
    localStorage.clear()
  })

  it('looks the word up with its sentence and shows lemma, translations by frequency and marked examples', async () => {
    const { popup } = setup()
    await popup.openFor(sentenceRange(), 'epubcfi(/6/4!/4/2,/1:5,/1:15)', { x: 100, top: 50, bottom: 70 })
    const lookupCall = apiMock.mock.calls.find(([path]) => path.endsWith('/words/lookup'))!
    expect(JSON.parse(String(lookupCall[1]!.body))).toEqual({ word: 'chuchotait', sentence: 'Elle chuchotait des mots.', wordPos: 5 })

    const wrapper = mount(WordPopupBody, { props: { popup } })
    await flushPromises()
    expect(wrapper.get('[data-testid="word-popup-word"]').text()).toBe('chuchotait')
    expect(wrapper.get('[data-testid="word-reading"]').text()).toBe('chuchoter, verb, Indicatif Imparfait, il/elle')
    expect(wrapper.text()).toContain('Conjugation · chuchoter')
    expect(apiMock.mock.calls.some(([path]) => path.includes('/conjugation'))).toBe(false)
    expect(wrapper.get('[data-testid="word-translations"]').text()).toContain('whispered')
    expect(wrapper.find('mark').text()).toBe('chuchotait')
    expect(wrapper.text()).toContain('Translations and examples from Reverso')
  })

  it('reads a plural noun with its headword, and names the verb reading only as an aside', async () => {
    const etoiles: WordLookupResult = {
      ...LOOKUP,
      word: 'étoiles',
      lemma: 'étoile',
      pos: 'npl',
      verbForms: [],
      conjugation: null,
      alsoVerb: { infinitive: 'étoiler', verbForms: [{ mood: 'Indicatif', tense: 'Présent', person: 'tu' }] },
    }
    apiMock.mockImplementation((path, init) => (path.endsWith('/words/lookup') ? respond(etoiles) : route(path, init)))
    const { popup } = setup()
    await popup.openFor(sentenceRange(), null, { x: 0, top: 0, bottom: 0 })
    const wrapper = mount(WordPopupBody, { props: { popup } })
    await flushPromises()
    expect(wrapper.get('[data-testid="word-reading"]').text()).toBe('étoile, plural noun')
    expect(wrapper.get('[data-testid="word-also-verb"]').text()).toBe('Also a verb form: Indicatif Présent, tu, of étoiler')
    expect(wrapper.text()).not.toContain('Conjugation')
  })

  it('saves the word with a purple highlight and the narration fragment, then offers the status', async () => {
    const { popup, saveHighlight } = setup()
    await popup.openFor(sentenceRange(), 'epubcfi(/6/4!/4/2,/1:5,/1:15)', { x: 100, top: 50, bottom: 70 })
    const wrapper = mount(WordPopupBody, { props: { popup } })
    await wrapper.get('[data-testid="word-save"]').trigger('click')
    await flushPromises()
    expect(saveHighlight).toHaveBeenCalledWith(expect.objectContaining({ color: '#C084FC', note: 'chuchoter: whispered, murmured' }))
    const saveCall = apiMock.mock.calls.find(([path, init]) => path.endsWith('/words') && init?.method === 'POST')!
    expect(JSON.parse(String(saveCall[1]!.body))).toMatchObject({
      lemma: 'chuchoter',
      surface: 'chuchotait',
      annotationId: 55,
      fragment: '#s2',
      bookId: 6498,
      bookFileId: 24283,
    })
    await nextTick()
    expect(wrapper.text()).toContain('Saved')
    expect(wrapper.text()).toContain('Learning')
  })

  it('sends a saved word to Anki when she asked for it, and says why when Anki cannot take it', async () => {
    ankiMock.sendOnSave.value = true
    ankiMock.send.mockResolvedValueOnce({ sent: 0, unchanged: 0, failure: 'not-running', message: null })
    const { popup } = setup()
    await popup.openFor(sentenceRange(), 'epubcfi(/6/4!/4/2,/1:5,/1:15)', { x: 100, top: 50, bottom: 70 })
    const wrapper = mount(WordPopupBody, { props: { popup } })
    await wrapper.get('[data-testid="word-save"]').trigger('click')
    await flushPromises()
    expect(ankiMock.send).toHaveBeenCalledWith({ ids: [SAVED.id] })
    expect(toastMock.error).toHaveBeenCalledWith('Not sent to Anki: Anki is not running, or AnkiConnect is not installed.')
    ankiMock.sendOnSave.value = false
  })

  it('takes back the highlight it drew when the word could not be saved, so a second Save never doubles it', async () => {
    const { popup, removeHighlight } = setup()
    apiMock.mockImplementation((path, init) =>
      path.endsWith('/words') && init?.method === 'POST' ? respond({ message: 'boom' }, 500) : route(path, init),
    )
    await popup.openFor(sentenceRange(), 'epubcfi(/6/4!/4/2,/1:5,/1:15)', { x: 100, top: 50, bottom: 70 })
    await popup.save()
    expect(removeHighlight).toHaveBeenCalledWith(55)
    expect(popup.saved.value).toBeNull()
  })

  it('says so when a status change fails, and keeps the status shown', async () => {
    const { popup } = setup()
    await popup.openFor(sentenceRange(), 'epubcfi(/6/4!/4/2,/1:5,/1:15)', { x: 100, top: 50, bottom: 70 })
    await popup.save()
    const before = popup.saved.value!.status
    apiMock.mockImplementation((path, init) => (init?.method === 'PATCH' ? respond({ message: 'boom' }, 500) : route(path, init)))
    await expect(popup.setStatus('known')).resolves.toBeUndefined()
    expect(popup.saved.value!.status).toBe(before)
    expect(toastMock.error).toHaveBeenCalled()
  })

  it('plays the sentence of this spot, never the last place the word was saved elsewhere', async () => {
    const cfi = 'epubcfi(/6/4!/4/2,/1:5,/1:15)'
    const place = (id: number, at: string) => ({
      id,
      wordId: 7,
      bookId: 6498,
      bookTitle: 'B',
      bookFileId: 24283,
      surface: 'chuchotait',
      sentence: 'Elle chuchotait des mots.',
      cfi: at,
      chapterTitle: null,
      sessionId: null,
      annotationId: 55,
      hasAudio: true,
      createdAt: SAVED.createdAt,
    })
    const saved = { ...SAVED, occurrences: [place(3, cfi), place(4, 'epubcfi(/6/8!/4/2,/1:0,/1:5)')] }
    apiMock.mockImplementation((path, init) =>
      path.includes('/words?') ? respond({ items: [saved], total: 1, page: 1, pageSize: 20 }) : route(path, init),
    )
    vi.stubGlobal(
      'Audio',
      class {
        src = ''
        constructor(src: string) {
          this.src = src
        }
        addEventListener() {}
        pause() {}
        play() {
          return Promise.resolve()
        }
      },
    )
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:clip', revokeObjectURL: () => undefined }))
    const { popup } = setup()
    await popup.openFor(sentenceRange(), cfi, { x: 0, top: 0, bottom: 0 })
    await flushPromises()
    await popup.play()
    expect(apiMock.mock.calls.some(([path]) => path === '/api/v1/words/occurrences/3/audio')).toBe(true)
    expect(apiMock.mock.calls.some(([path]) => path === '/api/v1/words/occurrences/4/audio')).toBe(false)
    vi.unstubAllGlobals()
  })

  it('opens as saved when the word is already saved at this spot, so Save cannot add a second highlight', async () => {
    const cfi = 'epubcfi(/6/4!/4/2,/1:5,/1:15)'
    const here = {
      ...SAVED,
      occurrences: [
        {
          id: 3,
          wordId: 7,
          bookId: 6498,
          bookTitle: 'B',
          bookFileId: 24283,
          surface: 'chuchotait',
          sentence: 'Elle chuchotait des mots.',
          cfi,
          chapterTitle: null,
          sessionId: null,
          annotationId: 55,
          hasAudio: false,
          createdAt: SAVED.createdAt,
        },
      ],
    }
    apiMock.mockImplementation((path, init) =>
      path.includes('/words?') ? respond({ items: [here], total: 1, page: 1, pageSize: 20 }) : route(path, init),
    )
    const { popup, saveHighlight } = setup()
    await popup.openFor(sentenceRange(), cfi, { x: 0, top: 0, bottom: 0 })
    const wrapper = mount(WordPopupBody, { props: { popup } })
    await flushPromises()
    expect(wrapper.find('[data-testid="word-save"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Saved')
    expect(saveHighlight).not.toHaveBeenCalled()
  })

  it('asks the AI only when the button is pressed, and labels the answer as not from Reverso', async () => {
    const { popup } = setup()
    await popup.openFor(sentenceRange(), null, { x: 0, top: 0, bottom: 0 })
    await flushPromises()
    expect(apiMock.mock.calls.some(([path]) => path.endsWith('/words/ai'))).toBe(false)
    const wrapper = mount(WordPopupBody, { props: { popup } })
    await wrapper.get('[data-testid="word-define"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="word-ai-define"]').text()).toContain('Definition written by your AI model, not Reverso')
    expect(wrapper.get('[data-testid="word-ai-define"]').text()).toContain('Parler à voix basse.')
  })

  it('shows when Reverso is unavailable instead of failing, and "Try again now" asks it at once', async () => {
    let down = true
    apiMock.mockImplementation((path, init) =>
      path.endsWith('/words/lookup') && down
        ? respond({ ...LOOKUP, translations: [], examples: [], provider: { state: 'unavailable', retryAt: '2026-12-11T18:00:00.000Z' } })
        : route(path, init),
    )
    const { popup } = setup()
    await popup.openFor(sentenceRange(), null, { x: 0, top: 0, bottom: 0 })
    const wrapper = mount(WordPopupBody, { props: { popup } })
    await flushPromises()
    expect(wrapper.text()).toContain('Reverso is not answering')
    expect(wrapper.text()).not.toContain('Reverso has no translation for this.')
    expect(wrapper.get('[data-testid="word-save"]').attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('Saving waits for Reverso')

    down = false
    await wrapper.get('[data-testid="word-retry"]').trigger('click')
    await flushPromises()
    const lookups = apiMock.mock.calls.filter(([path]) => path.endsWith('/words/lookup'))
    expect(JSON.parse(String(lookups.at(-1)![1]!.body))).toEqual({
      word: 'chuchotait',
      sentence: 'Elle chuchotait des mots.',
      wordPos: 5,
      retryNow: true,
    })
    expect(wrapper.find('[data-testid="word-retry"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="word-translations"]').text()).toContain('whispered')
    expect(wrapper.get('[data-testid="word-save"]').attributes('disabled')).toBeUndefined()
  })

  it('says plainly when Define and Explain are off, with a link to turn them on for an admin', async () => {
    const { popup } = setup()
    await popup.openFor(sentenceRange(), null, { x: 0, top: 0, bottom: 0 })
    const off = { ...popup, aiEnabled: computed(() => false) }
    const stubs = { RouterLink: RouterLinkStub }
    const admin = mount(WordPopupBody, { props: { popup: off }, global: { stubs } })
    await flushPromises()
    expect(admin.find('[data-testid="word-define"]').exists()).toBe(false)
    expect(admin.get('[data-testid="word-ai-off"]').text()).toContain('Define and Explain are off')
    expect(admin.getComponent(RouterLinkStub).props('to')).toEqual({ name: 'settings-admin-ai' })

    managesSettings.value = false
    const reader = mount(WordPopupBody, { props: { popup: off }, global: { stubs } })
    expect(reader.findComponent(RouterLinkStub).exists()).toBe(false)
    expect(reader.get('[data-testid="word-ai-off"]').text()).toContain('An admin can turn on Words')
    managesSettings.value = true
  })
})
