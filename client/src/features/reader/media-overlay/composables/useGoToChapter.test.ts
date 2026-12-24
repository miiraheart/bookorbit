import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FoliateMediaOverlayFilter, FoliateRenderer, FoliateTarget } from '@/features/reader/epub/composables/useFoliate'
import type { TtsCurrentBook } from '@/features/tts/lib/tts-state'
import { registerAudioFocusOwner, releaseAudioFocusOwner } from '@/lib/audio-focus'
import { useGoToChapter } from './useGoToChapter'
import { useMediaOverlay } from './useMediaOverlay'
import { makeFakeMediaOverlay } from './useMediaOverlay.fixture'

const book: TtsCurrentBook = { bookId: 1, bookFileId: 2, title: 'Test Book', author: 'Author', coverUrl: null, totalChapters: 5 }

// The chapter's document belongs to a frame, as in the reader, so its elements are not this window's.
function framedDocument(body: string): Document {
  const frame = document.createElement('iframe')
  document.body.append(frame)
  const doc = frame.contentDocument!
  doc.body.innerHTML = body
  return doc
}

const item = (text: string) => ({ text, sentence: null })
const plain = () => framedDocument('<p id="s1">Text</p>')
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function setup({
  target = { index: 3 },
  doc = plain(),
  navigate = () => Promise.resolve(),
  speaking = false,
}: { target?: FoliateTarget | null; doc?: Document | null; navigate?: () => unknown; speaking?: boolean } = {}) {
  const mo = makeFakeMediaOverlay()
  const onMoved = vi.fn<() => void>()
  const onNothingFollows = vi.fn<() => void>()
  const blockIndexForRange = vi.fn<(range: Range) => number>(() => 4)
  const { goToChapter } = useGoToChapter({
    navigate,
    getMediaOverlay: () => mo,
    getRenderer: () => ({ getContents: () => (doc ? [{ index: 3, doc }] : []) }) as unknown as FoliateRenderer,
    resolveTarget: () => target,
    speechActive: () => speaking,
    blockIndexForRange,
    onMoved,
    onNothingFollows,
  })
  const filter = () => mo.cue.mock.lastCall![1] as Promise<FoliateMediaOverlayFilter | null>
  return { mo, goToChapter, filter, onMoved, onNothingFollows, blockIndexForRange, player: useMediaOverlay() }
}

async function openPaused(options?: Parameters<typeof setup>[0]) {
  const reader = setup(options)
  await reader.player.cue(reader.mo, () => reader.mo.cue(0), book)
  reader.mo.cue.mockClear()
  return reader
}

describe('useGoToChapter', () => {
  beforeEach(() => {
    useMediaOverlay().stop()
    document.body.innerHTML = ''
  })

  it('takes the page and a paused narration there, still paused, without taking the speakers', async () => {
    const otherPause = vi.fn<() => void>()
    registerAudioFocusOwner('tts', otherPause)
    const { mo, goToChapter, filter, onMoved, onNothingFollows, player } = await openPaused()

    await goToChapter('c3.xhtml')
    await settle()

    expect(mo.cue).toHaveBeenCalledExactlyOnceWith(3, expect.any(Promise), true)
    expect((await filter())?.(item('c3.xhtml#s1'), 0, [])).toBe(true)
    expect(onMoved).toHaveBeenCalledOnce()
    expect(onNothingFollows).not.toHaveBeenCalled()
    expect(player.isPlaying.value).toBe(false)
    expect(otherPause).not.toHaveBeenCalled()
    releaseAudioFocusOwner('tts')
  })

  it('moves nothing when the page may not move', async () => {
    const { mo, goToChapter, onMoved } = await openPaused({ navigate: () => undefined })
    expect(goToChapter('c3.xhtml')).toBeUndefined()
    await settle()
    expect(mo.cue).not.toHaveBeenCalled()
    expect(onMoved).not.toHaveBeenCalled()
  })

  it('moves narration within the tap, before the page has loaded', async () => {
    const { mo, goToChapter } = await openPaused({ navigate: () => new Promise(() => {}) })
    void goToChapter('c3.xhtml')
    expect(mo.cue).toHaveBeenCalledOnce()
  })

  it('starts at the chapter heading inside a file, not at the start of the file', async () => {
    const doc = framedDocument('<p id="s1">Before</p><h2 id="part">Part</h2><p id="s2">After</p>')
    const { goToChapter, filter } = await openPaused({ target: { index: 3, anchor: (d) => d.getElementById('part') }, doc })
    await goToChapter('c3.xhtml#part')
    const accepts = await filter()
    expect(['c3.xhtml#s1', 'c3.xhtml#s2'].map((text) => accepts?.(item(text), 0, []))).toEqual([false, true])
  })

  it('leaves narration where it is when the page does not get to the chapter', async () => {
    const failed = await openPaused({ navigate: () => Promise.reject(new Error('offline')) })
    await expect(failed.goToChapter('c3.xhtml')).rejects.toThrow('offline')
    expect(await failed.filter()).toBeNull()
    failed.player.stop()

    const elsewhere = await openPaused({ doc: null })
    await elsewhere.goToChapter('c3.xhtml')
    expect(await elsewhere.filter()).toBeNull()
  })

  it('says so only when nothing is narrated from there on, not when the move was dropped', async () => {
    const { mo, goToChapter, onMoved, onNothingFollows } = await openPaused()
    mo.cue.mockResolvedValue(false)
    await goToChapter('c3.xhtml')
    await settle()
    expect(onNothingFollows).not.toHaveBeenCalled()

    mo.cue.mockResolvedValue(null)
    await goToChapter('c3.xhtml')
    await settle()
    expect(onNothingFollows).toHaveBeenCalledOnce()
    expect(onMoved).not.toHaveBeenCalled()
  })

  it('only moves the page without an open session, or for a link that leads nowhere', async () => {
    const closed = setup()
    await closed.goToChapter('c3.xhtml')
    await settle()
    expect(closed.mo.cue).not.toHaveBeenCalled()
    expect(closed.onNothingFollows).not.toHaveBeenCalled()

    const nowhere = await openPaused({ target: null })
    await nowhere.goToChapter('missing.xhtml')
    await settle()
    expect(nowhere.mo.cue).not.toHaveBeenCalled()
  })

  it('takes text to speech to the block at the chapter heading', async () => {
    const doc = framedDocument('<p>Before</p><h2 id="part">Part</h2>')
    const reader = setup({ speaking: true, doc, target: { index: 3, anchor: (d) => d.getElementById('part') } })
    await reader.goToChapter('c3.xhtml#part')
    await settle()
    expect(reader.blockIndexForRange).toHaveBeenCalledTimes(1)
    expect(reader.mo.cue).not.toHaveBeenCalled()
  })
})
