import { describe, expect, it } from 'vitest'
import { FakeAudio, audio, flush, fragment, installFakeMedia, makeBook, wordSmil } from './media-overlay-engine.fixture'
// @ts-expect-error public Foliate asset has no TypeScript declarations.
import { EPUB } from '../../../../../public/assets/foliate/epub.js'

describe('foliate MediaOverlay engine', () => {
  installFakeMedia()

  it('carries the sentence of each word in the highlight event', async () => {
    const { overlay, events } = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [2, 2]) }])

    await overlay.start(0)

    expect(events.highlight[0]).toMatchObject({ text: 'OPS/c1.xhtml#c1-s0-w0', sentence: 'OPS/c1.xhtml#c1-s0', sectionIndex: 0 })
  })

  it('leaves the sentence empty when the par sits only in the chapter seq', async () => {
    const smil = `<?xml version="1.0"?><smil xmlns="http://www.w3.org/ns/SMIL" xmlns:epub="http://www.idpf.org/2007/ops"><body><seq epub:textref="c1.xhtml"><par><text src="c1.xhtml#p1"/><audio src="a.mp4" clipBegin="0s" clipEnd="2s"/></par></seq></body></smil>`
    const { overlay, events } = makeBook([{ name: 'c1', smil }])

    await overlay.start(0)

    expect(events.highlight[0]).toMatchObject({ text: 'OPS/c1.xhtml#p1', sentence: null })
  })

  it('keeps one audio element and moves to the next chapter in another file on its own', async () => {
    const { overlay, loadBlob, events } = makeBook([
      { name: 'c1', smil: wordSmil('c1', 'a.mp4', [2]) },
      { name: 'c2', smil: wordSmil('c2', 'b.mp4', [2]) },
    ])
    overlay.unlock()
    await overlay.start(0)
    audio().loaded()
    await flush()

    audio().playTo(1.0)
    await flush()

    expect(FakeAudio.instances).toHaveLength(1)
    expect(audio().sources.filter((src) => src.startsWith('blob:'))).toHaveLength(2)
    expect(loadBlob.mock.calls.map(([src]) => src)).toEqual(['OPS/a.mp4', 'OPS/b.mp4'])
    expect(audio().paused).toBe(false)
    expect(fragment(events.highlight.at(-1))).toBe('c2-s0-w0')
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:1')
  })

  it('carries on into the next chapter in the same file without reloading or seeking', async () => {
    const { overlay, loadBlob, events } = makeBook([
      { name: 'c1', smil: wordSmil('c1', 'a.mp4', [2]) },
      { name: 'c2', smil: wordSmil('c2', 'a.mp4', [2], 1.0) },
    ])
    await overlay.start(0)
    audio().loaded()
    await flush()
    const seeks = audio().seeks.length

    audio().playTo(0.95)
    await flush()

    expect(loadBlob).toHaveBeenCalledTimes(1)
    expect(audio().sources).toHaveLength(1)
    expect(audio().seeks).toHaveLength(seeks)
    expect(fragment(events.highlight.at(-1))).toBe('c2-s0-w0')
    expect(events.state).not.toContain('paused')
  })

  it('steps by sentence with next and prev, seeking inside the loaded file', async () => {
    const { overlay, loadBlob, events } = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [3, 2, 2]) }])
    await overlay.start(0)
    audio().loaded()

    overlay.next()
    await flush()
    expect(fragment(events.highlight.at(-1))).toBe('c1-s1-w0')
    expect(audio().currentTime).toBe(1.5)

    overlay.next()
    await flush()
    expect(fragment(events.highlight.at(-1))).toBe('c1-s2-w0')

    overlay.prev()
    await flush()
    expect(fragment(events.highlight.at(-1))).toBe('c1-s1-w0')
    expect(loadBlob).toHaveBeenCalledTimes(1)
    expect(audio().sources).toHaveLength(1)
  })

  it('reports blocked, not playing, when the browser refuses to play, and plays on resume', async () => {
    const { overlay, events } = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [2]) }])
    FakeAudio.refusePlay = 'NotAllowedError'

    await overlay.start(0)
    await flush()

    expect(events.state).toEqual(['blocked'])
    expect(events.error.map((e) => e.code)).toEqual(['blocked'])

    FakeAudio.refusePlay = null
    audio().loaded()
    overlay.resume()

    expect(audio().paused).toBe(false)
    expect(audio().currentTime).toBe(0)
    expect(events.state.at(-1)).toBe('playing')
  })

  it('ignores the abort of a play that a newer source replaced', async () => {
    const { overlay, events } = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [2]) }])
    FakeAudio.refusePlay = 'AbortError'

    await overlay.start(0)
    await flush()

    expect(events.error).toEqual([])
    expect(events.state).not.toContain('blocked')
  })

  it('reports a pause the system makes, and stops advancing', async () => {
    const { overlay, events } = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [2]) }])
    await overlay.start(0)
    audio().loaded()

    audio().pause()

    expect(events.state.at(-1)).toBe('paused')
  })

  it('follows the voice again when the system resumes the audio itself', async () => {
    const { overlay, events } = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [3]) }])
    await overlay.start(0)
    audio().loaded()
    audio().pause()

    audio().paused = false
    audio().dispatchEvent(new Event('playing'))
    audio().playTo(1.1)

    expect(events.state.at(-1)).toBe('playing')
    expect(fragment(events.highlight.at(-1))).toBe('c1-s0-w2')
  })

  it('retries the file that failed to load when play is pressed, instead of playing the old one', async () => {
    const { overlay, loadBlob, events } = makeBook([
      { name: 'c1', smil: wordSmil('c1', 'a.mp4', [1]) },
      { name: 'c2', smil: wordSmil('c2', 'b.mp4', [2]) },
    ])
    let offline = true
    loadBlob.mockImplementation(async (src) => {
      if (offline && src === 'OPS/b.mp4') throw new Error('network')
      return new Blob([src])
    })
    await overlay.start(0)
    audio().loaded()

    audio().playTo(0.5)
    await flush()
    expect(events.error.map((e) => e.code)).toContain('load')
    expect(events.state.at(-1)).toBe('paused')

    offline = false
    expect(overlay.resume()).toBe(true)
    await flush()

    expect(audio().sources.filter((src) => src.startsWith('blob:'))).toHaveLength(2)
    expect(fragment(events.highlight.at(-1))).toBe('c2-s0-w0')
    expect(audio().paused).toBe(false)
  })

  it('ignores previous and next before anything was narrated', () => {
    const { overlay } = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [2]) }])

    expect(() => {
      overlay.next()
      overlay.prev()
    }).not.toThrow()
  })

  it('ends the session at the end of the book', async () => {
    const { overlay, events } = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [2]) }])
    await overlay.start(0)
    audio().loaded()

    audio().playTo(5)
    await flush()

    expect(events.state.at(-1)).toBe('ended')
    expect(events.unhighlight.at(-1)).toMatchObject({ gap: false })
    overlay.resume()
    expect(audio().paused).toBe(true)
  })

  it('keeps the sentence through a pause between two of its words', async () => {
    const { overlay, events } = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [2]) }])
    await overlay.start(0)
    audio().loaded()

    audio().playTo(0.3)
    audio().playTo(0.45)
    expect(events.unhighlight.filter((e) => e.gap)).toHaveLength(0)

    audio().playTo(0.6)
    expect(fragment(events.highlight.at(-1))).toBe('c1-s0-w1')
    expect(events.unhighlight.at(-1)).toMatchObject({ gap: true })
  })

  it('reports where it is in the chapter and the book from the overlay durations', async () => {
    const { book, overlay, events } = makeBook([
      { name: 'c1', smil: wordSmil('c1', 'a.mp4', [2]) },
      { name: 'c2', smil: wordSmil('c2', 'a.mp4', [4], 1.0) },
      { name: 'c3', smil: wordSmil('c3', 'b.mp4', [2]) },
    ])
    book.media = { duration: 3, durations: { c1_overlay: 1, c2_overlay: 2, c3_overlay: 1 } }
    await overlay.start(1)
    audio().loaded()

    audio().playTo(1.5)

    expect(events.progress.at(-1)).toEqual({ sectionIndex: 1, position: 0.5, duration: 1.9, before: 1, after: 1, total: 3 })
  })

  it('reports no book figure when an overlay has no duration', async () => {
    const { book, overlay, events } = makeBook([
      { name: 'c1', smil: wordSmil('c1', 'a.mp4', [2]) },
      { name: 'c2', smil: wordSmil('c2', 'a.mp4', [2], 1.0) },
    ])
    book.media = { durations: { c1_overlay: 1 } }
    await overlay.start(0)
    audio().loaded()

    audio().playTo(0.2)

    expect(events.progress.at(-1)).toMatchObject({ before: 0, after: null, total: null })
  })

  it('reads the refined overlay durations from the package document', async () => {
    const files = new Map([
      [
        'META-INF/container.xml',
        `<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
      ],
      [
        'OPS/content.opf',
        `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">x</dc:identifier><dc:title>T</dc:title><meta property="media:duration" refines="#c1_overlay">00:10:04.20</meta><meta property="media:duration">13:31:52.86</meta><meta property="media:active-class">-epub-media-overlay-active</meta></metadata><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml" media-overlay="c1_overlay"/><item id="c1_overlay" href="c1.smil" media-type="application/smil+xml"/></manifest><spine><itemref idref="c1"/></spine></package>`,
      ],
    ])
    const book = await new EPUB({
      loadText: async (src: string) => files.get(src) ?? null,
      loadBlob: async () => new Blob([]),
      getSize: () => 0,
    }).init()

    expect(book.media.duration).toBeCloseTo(48712.86)
    expect(book.media.durations).toEqual({ c1_overlay: 604.2 })
    expect(book.sections[0].mediaOverlay.id).toBe('c1_overlay')
  })
})
