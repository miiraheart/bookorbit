import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'

const apiMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => Promise<unknown>>())
vi.mock('@/lib/api', () => ({ api: apiMock, getValidToken: vi.fn<() => Promise<string | null>>(async () => 'token') }))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn<() => void>() } }))
vi.mock('@/features/auth/composables/useAuth', () => ({ useAuth: () => ({ user: ref({ id: 1, settings: { syncReaderPreferences: true } }) }) }))

import { useReaderSettings } from '../../shared/composables/useReaderSettings'
import { useReaderState } from '../../epub/composables/useReaderState'
import { useMediaOverlay } from '../../media-overlay/composables/useMediaOverlay'
import type { FoliateMediaOverlay } from '../../epub/composables/useFoliate'
import { useReaderComfort } from '../composables/useReaderComfort'
import { applyBionic } from '../lib/bionic'
import { LINE_FOCUS_CURRENT_CLASS } from '../lib/comfort-css'

function fakeOverlay(): FoliateMediaOverlay {
  return Object.assign(new EventTarget(), {
    start: vi.fn<() => Promise<boolean>>(async () => true),
    pause: vi.fn<() => void>(),
    resume: vi.fn<() => void>(),
    stop: vi.fn<() => void>(),
    next: vi.fn<() => void>(),
    prev: vi.fn<() => void>(),
    setRate: vi.fn<(rate: number) => void>(),
    setVolume: vi.fn<(volume: number) => void>(),
    unlock: vi.fn<() => void>(),
    narratedChapter: vi.fn<() => null>(() => null),
    seekBy: vi.fn<(seconds: number) => Promise<void>>(async () => {}),
    narrates: vi.fn<() => Promise<boolean>>(async () => true),
    cue: vi.fn<() => Promise<boolean>>(async () => true),
    place: vi.fn<() => null>(() => null),
  })
}

function defaultPatches(): Record<string, unknown>[] {
  return apiMock.mock.calls
    .filter(([url, init]) => url === '/api/v1/reader/defaults/epub' && (init as RequestInit | undefined)?.method === 'PATCH')
    .map(([, init]) => (JSON.parse(String((init as RequestInit).body)) as { set: Record<string, unknown> }).set)
}

function mountComfort(contents: { index: number; doc: Document }[] = []) {
  let api!: ReturnType<typeof useReaderComfort>
  const readerState = useReaderState()
  const wrapper = mount(
    defineComponent({
      setup() {
        api = useReaderComfort({
          bookSettings: useReaderSettings(30, 'epub'),
          readerState,
          mediaOverlay: useMediaOverlay(),
          shouldApplyStyles: ref(true),
          isFixedLayout: ref(false),
          containerRef: ref(null),
          foliateView: ref(null),
          getRenderer: () => Object.assign(new EventTarget(), { getContents: () => contents }) as never,
          mediaActiveClass: ref(null),
          redrawAnnotations: () => {},
          applyLook: () => {},
          reapplyRenderer: () => {},
          goTo: () => undefined,
        })
        return () => null
      },
    }),
  )
  return { wrapper, comfort: () => api, readerState }
}

describe('read-along settings while narration plays', () => {
  const overlay = useMediaOverlay()

  beforeEach(() => {
    localStorage.clear()
    overlay.setRate(1)
    apiMock.mockReset()
    apiMock.mockResolvedValue({ ok: false, json: async () => ({}) })
  })

  afterEach(() => {
    overlay.stop()
    vi.useRealTimers()
  })

  it('says the layout is overridden only while read-along really changes a paged layout', () => {
    const { wrapper, comfort, readerState } = mountComfort()
    readerState.setFlow('paginated')
    expect(comfort().flowForced.value).toBe(false)
    overlay.start(fakeOverlay(), () => undefined, { bookId: 1, bookFileId: 30, title: 'Book' } as never)
    expect(comfort().flowForced.value).toBe(true)
    expect(comfort().rendererFlow.value).toBe('scrolled')
    readerState.setFlow('scrolled')
    expect(comfort().flowForced.value).toBe(false)
    expect(comfort().rendererFlow.value).toBe('scrolled')
    comfort().updateComfort({ readAlongScrolledView: false })
    readerState.setFlow('paginated')
    expect(comfort().flowForced.value).toBe(false)
    expect(comfort().rendererFlow.value).toBe('paginated')
    wrapper.unmount()
  })

  it('applies a speed and a sleep timer chosen mid-narration, and saves both', () => {
    const { wrapper, comfort } = mountComfort()
    const mo = fakeOverlay()
    overlay.start(mo, () => undefined, { bookId: 1, bookFileId: 30, title: 'Book' } as never)

    comfort().updateComfort({ readAlongRate: 1.75 })
    expect(mo.setRate).toHaveBeenLastCalledWith(1.75)
    expect(overlay.rate.value).toBe(1.75)

    comfort().updateComfort({ readAlongSleepMinutes: 30 })
    expect(overlay.sleepTimer.activeMinutes.value).toBe(30)
    comfort().updateComfort({ readAlongSleepMinutes: 0 })
    expect(overlay.sleepTimer.activeMinutes.value).toBeNull()

    expect(defaultPatches()).toEqual([{ readAlongRate: 1.75 }, { readAlongSleepMinutes: 30 }, { readAlongSleepMinutes: 0 }])
    wrapper.unmount()
  })

  it('only saves where the speed settles when it changes in quick steps', async () => {
    vi.useFakeTimers()
    const { wrapper } = mountComfort()
    overlay.start(fakeOverlay(), () => undefined, { bookId: 1, bookFileId: 30, title: 'Book' } as never)
    overlay.increaseRate()
    await vi.advanceTimersByTimeAsync(100)
    overlay.increaseRate()
    await vi.advanceTimersByTimeAsync(100)
    overlay.increaseRate()
    expect(defaultPatches()).toEqual([])
    await vi.advanceTimersByTimeAsync(1000)
    expect(defaultPatches()).toEqual([{ readAlongRate: 1.75 }])
    wrapper.unmount()
  })
})

describe('bold word starts and read-aloud', () => {
  type Tts = new (doc: Document, walker: unknown, highlight: () => void, granularity: string) => { start: () => string }
  let TTS: Tts
  let textWalker: unknown

  beforeAll(async () => {
    Object.assign(globalThis, { NodeFilter: window.NodeFilter, Node: window.Node, XMLSerializer: window.XMLSerializer })
    const base = '../../../../../public/assets/foliate/'
    ;({ TTS } = (await import(/* @vite-ignore */ `${base}tts.js`)) as { TTS: Tts })
    ;({ textWalker } = (await import(/* @vite-ignore */ `${base}text-walker.js`)) as { textWalker: unknown })
  })

  it('reads whole words: the bold wrappers never reach the speech markup', () => {
    const doc = new DOMParser().parseFromString('<html lang="en"><body><p>Reading is wonderful today.</p></body></html>', 'text/html')
    const plain = new TTS(doc, textWalker, () => {}, 'word').start()
    applyBionic(doc)
    const bionic = new TTS(doc, textWalker, () => {}, 'word').start()
    expect(bionic).not.toMatch(/<b[\s>]/)
    expect(bionic).not.toContain('data-bo-inert')
    expect(bionic.replace(/<[^>]+>/g, '')).toBe(plain.replace(/<[^>]+>/g, ''))
    expect(bionic.replace(/<[^>]+>/g, '')).toContain('Reading is wonderful today.')
  })
})

describe('reading aids while narration is paused', () => {
  const overlay = useMediaOverlay()

  beforeEach(() => {
    localStorage.clear()
    apiMock.mockReset()
    apiMock.mockResolvedValue({ ok: false, json: async () => ({}) })
  })

  afterEach(() => overlay.stop())

  it('follow the page she turns to while paused, and go back to the voice when it plays again', async () => {
    const doc = document.implementation.createHTMLDocument('c')
    doc.body.innerHTML = '<p id="a">Narrated here.</p><p id="b">Next page.</p>'
    const { wrapper, comfort } = mountComfort([{ index: 0, doc }])
    comfort().updateComfort({ lineFocus: true })
    comfort().onChapterLoad(doc)
    const mo = fakeOverlay()
    overlay.start(mo, () => undefined, { bookId: 1, bookFileId: 2, title: 'Book', author: null, coverUrl: null } as never)
    mo.dispatchEvent(new CustomEvent('statechange', { detail: { state: 'playing' } }))
    mo.dispatchEvent(new CustomEvent('highlight', { detail: { text: 'c.xhtml#a', sentence: null, sectionIndex: 0 } }))
    await new Promise((resolve) => requestAnimationFrame(resolve))
    const focused = () => Array.from(doc.getElementsByClassName(LINE_FOCUS_CURRENT_CLASS)).map((el) => el.id)
    expect(focused()).toEqual(['a'])

    overlay.pause()
    await nextTick()
    const page = doc.createRange()
    page.selectNodeContents(doc.getElementById('b')!)
    comfort().onRelocate(page)
    expect(focused()).toEqual(['b'])

    overlay.resume()
    mo.dispatchEvent(new CustomEvent('statechange', { detail: { state: 'playing' } }))
    await nextTick()
    expect(focused()).toEqual(['a'])
    wrapper.unmount()
  })

  it('follow the voice again when narration plays after she had scrolled away and paused', async () => {
    const doc = document.implementation.createHTMLDocument('c')
    doc.body.innerHTML = '<p id="a">Narrated here.</p><p id="b">Next page.</p>'
    const { wrapper, comfort } = mountComfort([{ index: 0, doc }])
    comfort().updateComfort({ lineFocus: true })
    comfort().onChapterLoad(doc)
    const mo = fakeOverlay()
    overlay.start(mo, () => undefined, { bookId: 1, bookFileId: 2, title: 'Book', author: null, coverUrl: null } as never)
    mo.dispatchEvent(new CustomEvent('statechange', { detail: { state: 'playing' } }))
    mo.dispatchEvent(new CustomEvent('highlight', { detail: { text: 'c.xhtml#a', sentence: null, sectionIndex: 0 } }))
    await new Promise((resolve) => requestAnimationFrame(resolve))
    comfort().followPaused.value = true
    overlay.pause()
    await nextTick()
    const page = doc.createRange()
    page.selectNodeContents(doc.getElementById('b')!)
    comfort().onRelocate(page)
    overlay.resume()
    mo.dispatchEvent(new CustomEvent('statechange', { detail: { state: 'playing' } }))
    await nextTick()
    await nextTick()
    expect(comfort().followPaused.value).toBe(false)
    expect(Array.from(doc.getElementsByClassName(LINE_FOCUS_CURRENT_CLASS)).map((el) => el.id)).toEqual(['a'])
    wrapper.unmount()
  })
})
