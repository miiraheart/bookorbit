import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FoliateMediaOverlayFilter, FoliateRenderer, FoliateTarget } from '@/features/reader/epub/composables/useFoliate'
import type { TtsCurrentBook } from '@/features/tts/lib/tts-state'
import { registerAudioFocusOwner, releaseAudioFocusOwner } from '@/lib/audio-focus'
import { useChapterNarration } from './useChapterNarration'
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

const arrived = Promise.resolve()
const plain = () => framedDocument('<p id="s1">Text</p>')

function setup(target: FoliateTarget | null, doc: Document | null) {
  const mo = makeFakeMediaOverlay()
  const renderer = { getContents: () => (doc ? [{ index: 3, doc }] : []) } as unknown as FoliateRenderer
  const chapter = useChapterNarration({ getMediaOverlay: () => mo, getRenderer: () => renderer, resolveTarget: () => target })
  const filter = () => mo.cue.mock.lastCall![1] as Promise<FoliateMediaOverlayFilter | null>
  return { mo, chapter, filter, player: useMediaOverlay() }
}

const item = (text: string) => ({ text, sentence: null })

describe('useChapterNarration', () => {
  beforeEach(() => {
    useMediaOverlay().stop()
    document.body.innerHTML = ''
  })

  it('takes a paused session to the chapter, still paused and without taking the speakers', async () => {
    const otherPause = vi.fn<() => void>()
    registerAudioFocusOwner('tts', otherPause)
    const { mo, chapter, player, filter } = setup({ index: 3, anchor: () => 0 }, plain())
    await player.cue(mo, () => mo.cue(0), book)

    expect(await chapter.follow('c3.xhtml', arrived)).toBe(true)

    expect(mo.cue).toHaveBeenLastCalledWith(3, expect.any(Promise), true)
    expect((await filter())?.(item('c3.xhtml#s1'), 0, [])).toBe(true)
    expect(player.isPlaying.value).toBe(false)
    expect(otherPause).not.toHaveBeenCalled()
    releaseAudioFocusOwner('tts')
  })

  it('moves narration within the tap, before the page has loaded', async () => {
    const { mo, chapter, player } = setup({ index: 3 }, plain())
    await player.cue(mo, () => mo.cue(0), book)
    mo.cue.mockClear()

    void chapter.follow('c3.xhtml', new Promise(() => {}))

    expect(mo.cue).toHaveBeenCalledOnce()
  })

  it('starts at the chapter heading inside a file, not at the start of the file', async () => {
    const doc = framedDocument('<p id="s1">Before</p><h2 id="part">Part</h2><p id="s2">After</p>')
    const { mo, chapter, player, filter } = setup({ index: 3, anchor: (d) => d.getElementById('part') }, doc)
    await player.cue(mo, () => mo.cue(0), book)

    await chapter.follow('c3.xhtml#part', arrived)

    const accepts = await filter()
    expect(['c3.xhtml#s1', 'c3.xhtml#s2'].map((text) => accepts?.(item(text), 0, []))).toEqual([false, true])
  })

  it('leaves narration where it is when the page does not get to the chapter', async () => {
    const failed = setup({ index: 3 }, plain())
    await failed.player.cue(failed.mo, () => failed.mo.cue(0), book)
    await failed.chapter.follow('c3.xhtml', Promise.reject(new Error('offline')))
    expect(await failed.filter()).toBeNull()
    failed.player.stop()

    const elsewhere = setup({ index: 3 }, null)
    await elsewhere.player.cue(elsewhere.mo, () => elsewhere.mo.cue(0), book)
    await elsewhere.chapter.follow('c3.xhtml', arrived)
    expect(await elsewhere.filter()).toBeNull()
  })

  it('does nothing without an open session, or for a link that leads nowhere', async () => {
    const closed = setup({ index: 3 }, plain())
    expect(await closed.chapter.follow('c3.xhtml', arrived)).toBe(false)
    expect(closed.mo.cue).not.toHaveBeenCalled()

    const nowhere = setup(null, plain())
    await nowhere.player.cue(nowhere.mo, () => nowhere.mo.cue(0), book)
    nowhere.mo.cue.mockClear()
    expect(await nowhere.chapter.follow('missing.xhtml', arrived)).toBe(false)
    expect(nowhere.mo.cue).not.toHaveBeenCalled()
  })
})
