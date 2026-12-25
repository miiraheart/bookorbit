import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import type { FoliateNarratedChapter } from '../../epub/composables/useFoliate'
import { useLyricsChapter } from '../composables/useLyricsChapter'

import { useMediaOverlay } from '../../media-overlay/composables/useMediaOverlay'
import { startMediaOverlayWithFallback } from '../../media-overlay/lib/media-overlay-start'
import { audio, FakeAudio, flush, fragment, installFakeMedia, makeBook, wordSmil } from '../../media-overlay/lib/media-overlay-engine.fixture'
import { fragmentId } from '../lib/lyrics'

describe('the narrated chapter the engine gives the lyrics view', () => {
  installFakeMedia()

  it('lists the items of the chapter being played, with their sentences, and loads its document', async () => {
    const { book, overlay } = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [2, 1]) }])
    const doc = new DOMParser().parseFromString('<html xmlns="http://www.w3.org/1999/xhtml"><body/></html>', 'application/xhtml+xml')
    book.sections[0].createDocument = vi.fn<() => Promise<Document>>(async () => doc)
    expect(overlay.narratedChapter()).toBeNull()

    await overlay.start(0)
    const chapter = overlay.narratedChapter()
    expect(chapter.sectionIndex).toBe(0)
    expect(chapter.href).toBe('OPS/c1.xhtml')
    expect(chapter.items).toEqual([
      { text: 'OPS/c1.xhtml#c1-s0-w0', sentence: 'OPS/c1.xhtml#c1-s0' },
      { text: 'OPS/c1.xhtml#c1-s0-w1', sentence: 'OPS/c1.xhtml#c1-s0' },
      { text: 'OPS/c1.xhtml#c1-s1-w0', sentence: 'OPS/c1.xhtml#c1-s1' },
    ])
    expect(await chapter.loadDocument()).toBe(doc)
    overlay.stop()
  })

  it('hands out the same items while the chapter stays, so work done on them can be kept', async () => {
    const { book, overlay } = makeBook([
      { name: 'c1', smil: wordSmil('c1', 'a.mp4', [2]) },
      { name: 'c2', smil: wordSmil('c2', 'b.mp4', [2]) },
    ])
    for (const section of book.sections) section.createDocument = vi.fn<() => Promise<Document>>(async () => document)
    await overlay.start(0)
    const first = overlay.narratedChapter().items
    expect(overlay.narratedChapter().items).toBe(first)
    expect(Object.isFrozen(first)).toBe(true)

    await overlay.start(1)
    await flush()
    expect(overlay.narratedChapter().items).not.toBe(first)
    overlay.stop()
  })
})

describe('a tap on a lyrics line, through the session a tap uses', () => {
  installFakeMedia()
  const session = useMediaOverlay()
  const BOOK = { bookId: 1, bookFileId: 2, title: 'Book', author: null, coverUrl: null } as never

  afterEach(() => session.stop())

  // What ReaderView's jumpToLyricsLine does through beginNarration, for the section the lines were built for.
  function tap(overlay: Parameters<typeof session.start>[0], section: number, target: string) {
    const id = fragmentId(target)
    return session.start(
      overlay,
      () =>
        startMediaOverlayWithFallback(
          overlay,
          section,
          (item) => fragmentId(item.text) === id,
          () => session.isActive.value,
        ),
      BOOK,
    )
  }

  async function playing(chapters: { name: string; smil: string }[]) {
    const made = makeBook(chapters)
    await session.start(made.overlay, () => made.overlay.start(0), BOOK)
    audio().loaded()
    await flush()
    return made
  }

  it('moves narration to the tapped word on the same audio element, keeping the sleep timer', async () => {
    const { overlay, events } = await playing([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [2, 2]) }])
    session.sleepTimer.startTimer(15)
    await tap(overlay, 0, 'OPS/c1.xhtml#c1-s1-w1')
    expect(FakeAudio.instances).toHaveLength(1)
    expect(fragment(events.highlight.at(-1))).toBe('c1-s1-w1')
    expect(audio().paused).toBe(false)
    expect(session.sleepTimer.activeMinutes.value).toBe(15)
  })

  it('plays from the tapped line when narration was paused', async () => {
    const { overlay, events } = await playing([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [2, 2]) }])
    session.pause()
    expect(audio().paused).toBe(true)
    await tap(overlay, 0, 'OPS/c1.xhtml#c1-s1-w0')
    expect(fragment(events.highlight.at(-1))).toBe('c1-s1-w0')
    expect(audio().paused).toBe(false)
  })

  it('lands paused on the tapped line when a pause comes while the tap is looking for it', async () => {
    const { overlay, events } = await playing([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [2, 2]) }])
    const moving = tap(overlay, 0, 'OPS/c1.xhtml#c1-s1-w0')
    session.pause()
    await moving
    await flush()
    expect(fragment(events.highlight.at(-1))).toBe('c1-s1-w0')
    expect(audio().paused).toBe(true)
  })

  it('plays again from the tapped line after the end of the book', async () => {
    const { overlay, events } = await playing([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [2, 2]) }])
    audio().playTo(5)
    await flush()
    expect(events.state.at(-1)).toBe('ended')
    await tap(overlay, 0, 'OPS/c1.xhtml#c1-s0-w1')
    await flush()
    expect(fragment(events.highlight.at(-1))).toBe('c1-s0-w1')
    expect(audio().paused).toBe(false)
    expect(events.state.at(-1)).toBe('playing')
  })

  it('jumps into the chapter the lines show, even after narration moved on to the next one', async () => {
    const { overlay, events } = await playing([
      { name: 'c1', smil: wordSmil('c1', 'a.mp4', [2, 2]) },
      { name: 'c2', smil: wordSmil('c2', 'a.mp4', [2], 2) },
    ])
    await overlay.start(1)
    expect(events.highlight.at(-1)?.sectionIndex).toBe(1)
    await tap(overlay, 0, 'OPS/c1.xhtml#c1-s1-w0')
    expect(events.highlight.at(-1)).toMatchObject({ text: 'OPS/c1.xhtml#c1-s1-w0', sectionIndex: 0 })
  })
})

function source(sectionIndex: number, loadDocument: () => Promise<Document>): FoliateNarratedChapter {
  return { sectionIndex, href: 'OPS/c.xhtml', items: [{ text: 'OPS/c.xhtml#a', sentence: null }], loadDocument }
}

function docWith(text: string): Document {
  return new DOMParser().parseFromString(
    `<html xmlns="http://www.w3.org/1999/xhtml"><body><p id="a">${text}</p></body></html>`,
    'application/xhtml+xml',
  )
}

describe('lyrics chapter loading', () => {
  it('waits for the overlay to reach the narrated chapter, retrying on the next word, then stops', async () => {
    const fragment = ref('OPS/c.xhtml#a')
    const ready = ref(false)
    const load = vi.fn<() => Promise<Document>>(async () => docWith('Ready.'))
    const { chapter } = useLyricsChapter({
      active: () => true,
      sectionIndex: () => 5,
      fragment: () => fragment.value,
      narratedChapter: () => source(ready.value ? 5 : 4, load),
    })
    await nextTick()
    expect(load).not.toHaveBeenCalled()
    ready.value = true
    fragment.value = 'OPS/c.xhtml#b'
    await vi.waitFor(() => expect(chapter.value?.lines[0]?.text).toBe('Ready.'))
    fragment.value = 'OPS/c.xhtml#c'
    await nextTick()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('loads a chapter once, however many words are narrated in it, and again only for a new chapter', async () => {
    const active = ref(true)
    const section = ref<number | null>(3)
    const load = vi.fn<() => Promise<Document>>(async () => docWith('Hello.'))
    const fragment = ref('OPS/c.xhtml#a')
    const { chapter } = useLyricsChapter({
      active: () => active.value,
      sectionIndex: () => section.value,
      fragment: () => fragment.value,
      narratedChapter: () => source(section.value ?? -1, load),
    })
    await vi.waitFor(() => expect(chapter.value?.lines.map((line) => line.text)).toEqual(['Hello.']))
    for (const word of ['b', 'c', 'unknown']) {
      fragment.value = `OPS/c.xhtml#${word}`
      await nextTick()
    }
    expect(load).toHaveBeenCalledTimes(1)

    section.value = 4
    await vi.waitFor(() => expect(chapter.value?.sectionIndex).toBe(4))
    expect(load).toHaveBeenCalledTimes(2)

    active.value = false
    await nextTick()
    expect(chapter.value).toBeNull()
  })

  it('shows an empty chapter instead of retrying when the document cannot be read', async () => {
    const load = vi.fn<() => Promise<Document>>(async () => {
      throw new Error('missing')
    })
    const fragment = ref('OPS/c.xhtml#a')
    const { chapter } = useLyricsChapter({
      active: () => true,
      sectionIndex: () => 2,
      fragment: () => fragment.value,
      narratedChapter: () => source(2, load),
    })
    await vi.waitFor(() => expect(chapter.value).toEqual({ sectionIndex: 2, lines: [], lineOf: new Map() }))
    fragment.value = 'OPS/c.xhtml#b'
    await nextTick()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('drops a slow chapter that narration already left', async () => {
    const section = ref(1)
    let release: (doc: Document) => void = () => undefined
    const slow = new Promise<Document>((resolve) => (release = resolve))
    const { chapter } = useLyricsChapter({
      active: () => true,
      sectionIndex: () => section.value,
      fragment: () => null,
      narratedChapter: () => source(section.value, section.value === 1 ? () => slow : async () => docWith('Second.')),
    })
    section.value = 2
    await vi.waitFor(() => expect(chapter.value?.sectionIndex).toBe(2))
    release(docWith('First.'))
    await slow
    await nextTick()
    expect(chapter.value?.lines[0]?.text).toBe('Second.')
  })
})
