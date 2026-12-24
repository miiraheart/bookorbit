import { describe, expect, it } from 'vitest'
// @ts-expect-error public Foliate asset has no TypeScript declarations.
import { EPUB } from '../../../../../public/assets/foliate/epub.js'
import { FakeAudio, audio, flush, fragment, installFakeMedia, makeBook, wordSmil } from './media-overlay-engine.fixture'

const smil = (pars: string) => `<?xml version="1.0"?><smil xmlns="http://www.w3.org/ns/SMIL"><body>${pars}</body></smil>`
const par = (chapter: string, id: string, src: string, begin: number, end?: number) =>
  `<par><text src="${chapter}.xhtml#${id}"/><audio src="${src}" clipBegin="${begin}s"${end === undefined ? '' : ` clipEnd="${end}s"`}/></par>`

describe('foliate MediaOverlay engine: skip edge cases from review', () => {
  installFakeMedia()

  it('keeps the exact skip target through a retry that fails again', async () => {
    const { overlay, loadBlob } = makeBook([
      { name: 'c1', smil: wordSmil('c1', 'a.mp4', [10, 10]) },
      { name: 'c2', smil: wordSmil('c2', 'b.mp4', [10, 10]) },
    ])
    let offline = true
    loadBlob.mockImplementation(async (src) => (offline && src === 'OPS/b.mp4' ? (null as unknown as Blob) : new Blob([src])))
    await overlay.start(0)
    audio().loaded()
    audio().playTo(5.2)

    await overlay.seekBy(10)
    overlay.resume()
    await flush()
    offline = false
    overlay.resume()
    await flush()
    audio().loaded()

    expect(audio().currentTime).toBeCloseTo(5.3)
  })

  it('waits for a Previous still loading the chapter before it before skipping from there', async () => {
    let releaseA!: () => void
    const gate = new Promise<void>((resolve) => (releaseA = resolve))
    const files = new Map([
      ['OPS/c1.smil', wordSmil('c1', 'a.mp4', [30, 30])],
      ['OPS/c2.smil', wordSmil('c2', 'b.mp4', [10, 10])],
    ])
    const { overlay, events } = makeBook(
      [
        { name: 'c1', smil: '' },
        { name: 'c2', smil: '' },
      ],
      async (src) => {
        if (src === 'OPS/c1.smil') await gate
        return files.get(src) ?? null
      },
    )
    await overlay.start(1)
    audio().loaded()
    audio().playTo(0.5)

    overlay.prev()
    const skipping = overlay.seekBy(-10)
    releaseA()
    await skipping
    await flush()
    audio().loaded()

    // Previous lands on the last sentence of c1 (15 s); 10 s back from there is 5 s, word 10.
    expect(audio().currentTime).toBeCloseTo(5)
    expect(fragment(events.highlight.at(-1))).toBe('c1-s0-w10')
  })

  it('reports the clock from known clip lengths after a skip into another file', async () => {
    const { book, overlay, events } = makeBook([{ name: 'c1', smil: smil(par('c1', 'p0', 'a.mp4', 0) + par('c1', 'p1', 'b.mp4', 0, 30)) }])
    book.media = { durations: { c1_overlay: 60 } }
    await overlay.start(0)
    audio().loaded(30)
    audio().playTo(5)

    await overlay.seekBy(30)

    expect(events.progress.at(-1)).toMatchObject({ position: expect.closeTo(35), duration: expect.closeTo(60) })
  })

  it('does not skip across audio whose length is unknown', async () => {
    const { book, overlay, events, loadBlob } = makeBook([
      { name: 'c1', smil: smil(par('c1', 'p0', 'a.mp4', 0) + par('c1', 'p1', 'b.mp4', 0) + par('c1', 'p2', 'c.mp4', 0, 30)) },
    ])
    book.media = { durations: { c1_overlay: 90 } }
    await overlay.cue(0)

    await overlay.seekBy(10)

    expect(FakeAudio.instances.flatMap((element) => element.sources)).toEqual([])
    expect(events.highlight).toEqual([])
    expect(loadBlob).not.toHaveBeenCalled()
  })

  it('skips within one section of an overlay file that several sections share', async () => {
    const shared = smil(
      par('c1', 'a0', 'a.mp4', 0, 10) + par('c1', 'a1', 'a.mp4', 10, 20) + par('c2', 'b0', 'a.mp4', 20, 30) + par('c2', 'b1', 'a.mp4', 30, 40),
    )
    const book = new EPUB({ loadText: async () => shared, loadBlob: async (src: string) => new Blob([src]), getSize: () => 0 })
    const item = { id: 'shared_overlay', href: 'OPS/shared.smil' }
    book.sections = [
      { id: 'OPS/c1.xhtml', mediaOverlay: item },
      { id: 'OPS/c2.xhtml', mediaOverlay: item },
    ]
    book.media = {}
    const overlay = book.getMediaOverlay()
    const lit: { text: string; sectionIndex: number }[] = []
    overlay.addEventListener('highlight', (e: Event) => lit.push((e as CustomEvent).detail))
    await overlay.start(1)
    audio().loaded()
    audio().playTo(25)

    await overlay.seekBy(-10)

    // 5 s into c2's clips, 10 s back: 5 s before the end of c1's 20 s, so 15 s in a1, section 0.
    expect(lit.at(-1)).toMatchObject({ text: 'OPS/c1.xhtml#a1', sectionIndex: 0 })
    expect(audio().currentTime).toBeCloseTo(15)
  })
})
