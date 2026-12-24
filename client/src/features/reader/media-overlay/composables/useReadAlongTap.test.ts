import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FoliateRenderer } from '@/features/reader/epub/composables/useFoliate'
import type { TtsCurrentBook } from '@/features/tts/lib/tts-state'
import { useMediaOverlay } from './useMediaOverlay'
import { makeFakeMediaOverlay } from './useMediaOverlay.fixture'
import { useReadAlongTap } from './useReadAlongTap'

const book: TtsCurrentBook = { bookId: 1, bookFileId: 2, title: 'Test Book', author: 'Author', coverUrl: null, totalChapters: 5 }
const original = Range.prototype.getClientRects

function chapter() {
  const doc = new DOMParser().parseFromString(
    '<!doctype html><html><body><p id="p"><span id="s1">The keeper climbed. </span><span id="s2">Salt crusted the rail.</span></p></body></html>',
    'text/html',
  )
  const text = doc.getElementById('s2')!.firstChild as Text
  doc.elementFromPoint = vi.fn<Document['elementFromPoint']>(() => doc.getElementById('s2'))
  ;(doc as Document & { caretRangeFromPoint: () => Range }).caretRangeFromPoint = () => {
    const range = doc.createRange()
    range.setStart(text, 3)
    return range
  }
  Range.prototype.getClientRects = (() => [{ left: 0, top: 0, right: 1000, bottom: 1000 }]) as unknown as Range['getClientRects']
  return doc
}

function setup() {
  const doc = chapter()
  const mo = makeFakeMediaOverlay()
  const renderer = Object.assign(new EventTarget(), { getContents: () => [{ index: 4, doc }] }) as unknown as FoliateRenderer & EventTarget
  const undoMove = vi.fn<() => void>()
  const onMove = vi.fn<() => () => void>(() => undoMove)
  let lyrics = false
  const tap = useReadAlongTap({ getMediaOverlay: () => mo, getRenderer: () => renderer, lyricsOpen: () => lyrics, onMove })
  return { doc, mo, renderer, onMove, undoMove, tap, openLyrics: () => (lyrics = true) }
}

describe('useReadAlongTap', () => {
  beforeEach(() => {
    useMediaOverlay().stop()
  })
  afterEach(() => {
    Range.prototype.getClientRects = original
  })

  it('captures nothing while no read-along session is open', () => {
    const { doc, tap } = setup()
    expect(tap.capture(doc, 10, 10, 400)).toBeNull()
  })

  it('moves the open session to the tapped sentence of the tapped chapter, and says so', async () => {
    const { doc, mo, tap, onMove } = setup()
    useMediaOverlay().start(mo, vi.fn<() => void>(), book)
    mo.start.mockClear()

    const tapped = tap.capture(doc, 10, 10, 400)!
    expect(tapped.sectionIndex).toBe(4)

    expect(await tap.take(tapped)).toBe(true)
    expect(mo.narrates).toHaveBeenCalledWith(4, tapped.filter)
    expect(mo.start).toHaveBeenCalledWith(4, tapped.filter)
    expect(onMove).toHaveBeenCalledOnce()
    expect(tapped.filter({ text: 'c.xhtml#s2', sentence: null }, 0, [])).toBe(true)
    expect(tapped.filter({ text: 'c.xhtml#s1', sentence: null }, 0, [])).toBe(false)
  })

  it('unlocks the audio while the finger is still on the glass, so the move can play on a phone', () => {
    const { doc, mo, tap } = setup()
    useMediaOverlay().start(mo, vi.fn<() => void>(), book)
    mo.unlock.mockClear()

    expect(tap.capture(doc, 10, 10, 400)).not.toBeNull()
    expect(mo.unlock).toHaveBeenCalledOnce()

    expect(tap.capture(doc, 10, 10, 20)).toBeNull()
    expect(mo.unlock).toHaveBeenCalledOnce()
  })

  it('gives the tap back when the tapped text is not narrated', async () => {
    const { doc, mo, tap, onMove } = setup()
    useMediaOverlay().start(mo, vi.fn<() => void>(), book)
    mo.start.mockClear()
    mo.narrates.mockResolvedValue(false)

    expect(await tap.take(tap.capture(doc, 10, 10, 400)!)).toBe(false)
    expect(mo.start).not.toHaveBeenCalled()
    expect(onMove).not.toHaveBeenCalled()
  })

  it('keeps a tap dropped by a player button dropped, even when its text turns out not to be narrated', async () => {
    const { doc, mo, tap } = setup()
    const player = useMediaOverlay()
    player.start(mo, vi.fn<() => void>(), book)
    let answer!: (narrated: boolean) => void
    mo.narrates.mockImplementationOnce(() => new Promise<boolean>((resolve) => (answer = resolve)))

    const taking = tap.take(tap.capture(doc, 10, 10, 400)!)
    player.skipBack()
    answer(false)

    expect(await taking).toBe(true)
  })

  it('gives following back when the tapped place could not be played', async () => {
    const { doc, mo, tap, onMove, undoMove } = setup()
    useMediaOverlay().start(mo, vi.fn<() => void>(), book)
    mo.start.mockResolvedValue(false)

    expect(await tap.take(tap.capture(doc, 10, 10, 400)!)).toBe(true)

    expect(onMove).toHaveBeenCalledOnce()
    expect(undoMove).toHaveBeenCalledOnce()
  })

  it('drops a tap when a player button was pressed after it', async () => {
    const { doc, mo, tap } = setup()
    const player = useMediaOverlay()
    player.start(mo, vi.fn<() => void>(), book)
    mo.start.mockClear()

    const tapped = tap.capture(doc, 10, 10, 400)!
    player.skipForward()

    expect(await tap.take(tapped)).toBe(true)
    expect(mo.start).not.toHaveBeenCalled()
  })

  it('lets a later tap win when the check of an earlier one answers last', async () => {
    const { doc, mo, tap } = setup()
    useMediaOverlay().start(mo, vi.fn<() => void>(), book)
    mo.start.mockClear()
    let answerFirst!: (narrated: boolean) => void
    mo.narrates.mockImplementationOnce(() => new Promise<boolean>((resolve) => (answerFirst = resolve)))

    const first = tap.capture(doc, 10, 10, 400)!
    const firstTaken = tap.take(first)
    const second = tap.capture(doc, 10, 10, 400)!
    expect(await tap.take(second)).toBe(true)
    answerFirst(true)

    expect(await firstTaken).toBe(true)
    expect(mo.start).toHaveBeenCalledExactlyOnceWith(4, second.filter)
  })

  it('leaves taps to the lyrics view, and taps right after a scroll alone', () => {
    const { doc, mo, tap, renderer, openLyrics } = setup()
    useMediaOverlay().start(mo, vi.fn<() => void>(), book)

    tap.watchScroll()
    renderer.dispatchEvent(new Event('scroll'))
    expect(tap.capture(doc, 10, 10, 400)).toBeNull()

    openLyrics()
    expect(tap.capture(doc, 10, 10, 400)).toBeNull()
  })

  it('leaves alone the tap that closed the selection popup', () => {
    const { doc, mo, tap } = setup()
    useMediaOverlay().start(mo, vi.fn<() => void>(), book)

    tap.noteSelectionInteraction(true)

    expect(tap.capture(doc, 10, 10, 400)).toBeNull()
  })

  describe('on the layer laid over the page while narration plays', () => {
    function frameAt(doc: Document, rect: { left: number; top: number; width: number; height: number }, size: { width: number; height: number }) {
      const frame = document.createElement('iframe')
      frame.getBoundingClientRect = () => ({ ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height }) as DOMRect
      Object.defineProperty(frame, 'offsetWidth', { value: size.width })
      Object.defineProperty(frame, 'offsetHeight', { value: size.height })
      Object.defineProperty(doc, 'defaultView', { value: { frameElement: frame, getSelection: () => null } })
    }
    const pointer = (type: string, x: number, y: number) => new MouseEvent(type, { clientX: x, clientY: y }) as PointerEvent

    it('hit tests a short tap into the chapter, in the scaled page coordinates', async () => {
      const { doc, mo, tap } = setup()
      useMediaOverlay().start(mo, vi.fn<() => void>(), book)
      mo.start.mockClear()
      frameAt(doc, { left: 100, top: 0, width: 400, height: 800 }, { width: 800, height: 1600 })

      tap.layerPointerDown(pointer('pointerdown', 300, 400))
      expect(await tap.layerPointerUp(pointer('pointerup', 302, 401))).toBe(true)

      expect(doc.elementFromPoint).toHaveBeenCalledWith(404, 802)
      expect(mo.start).toHaveBeenCalled()
    })

    it('does not take a swipe', async () => {
      const { doc, mo, tap } = setup()
      useMediaOverlay().start(mo, vi.fn<() => void>(), book)
      frameAt(doc, { left: 0, top: 0, width: 800, height: 800 }, { width: 800, height: 800 })

      tap.layerPointerDown(pointer('pointerdown', 300, 400))
      expect(await tap.layerPointerUp(pointer('pointerup', 380, 400))).toBe(false)
    })
  })
})
