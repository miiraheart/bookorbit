import { describe, expect, it } from 'vitest'
import { audio, flush, fragment, installFakeMedia, makeBook, wordSmil } from './media-overlay-engine.fixture'

// wordSmil writes one word every 0.5 s, each 0.4 s long: word n starts at n * 0.5. Two sentences of
// ten words make a 9.9 s chapter, two of thirty a 29.9 s one.
const twoChapters = () =>
  makeBook([
    { name: 'c1', smil: wordSmil('c1', 'a.mp4', [10, 10]) },
    { name: 'c2', smil: wordSmil('c2', 'b.mp4', [10, 10]) },
  ])
const longChapter = () => makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [30, 30]) }])

describe('foliate MediaOverlay engine: skipping by seconds', () => {
  installFakeMedia()

  it('moves 10 s forward inside the chapter, to the exact time and the word under it, and keeps playing', async () => {
    const { overlay, events } = longChapter()
    await overlay.start(0)
    audio().loaded()
    audio().playTo(2)

    await overlay.seekBy(10)

    expect(audio().currentTime).toBe(12)
    expect(fragment(events.highlight.at(-1))).toBe('c1-s0-w24')
    expect(audio().paused).toBe(false)
    expect(events.state.at(-1)).toBe('playing')
  })

  it('moves 10 s back inside the chapter', async () => {
    const { overlay, events } = longChapter()
    await overlay.start(0)
    audio().loaded()
    audio().playTo(12.2)

    await overlay.seekBy(-10)

    expect(audio().currentTime).toBeCloseTo(2.2)
    expect(fragment(events.highlight.at(-1))).toBe('c1-s0-w4')
  })

  it('stays at the start of the book when there is nothing before', async () => {
    const { overlay, events } = twoChapters()
    await overlay.start(0)
    audio().loaded()
    audio().playTo(3)

    await overlay.seekBy(-10)

    expect(audio().currentTime).toBe(0)
    expect(fragment(events.highlight.at(-1))).toBe('c1-s0-w0')
  })

  it('crosses back into the previous narrated chapter, that far from its end', async () => {
    const { overlay, events } = twoChapters()
    await overlay.start(1)
    audio().loaded()
    audio().playTo(3)

    await overlay.seekBy(-10)
    audio().loaded()

    // 7 s before the end of c1 (9.9 s) is 2.9 s, inside word 5 (2.5 s).
    expect(audio().currentTime).toBeCloseTo(2.9)
    expect(fragment(events.highlight.at(-1))).toBe('c1-s0-w5')
    expect(events.highlight.at(-1)?.sectionIndex).toBe(0)
  })

  it('crosses forward into the next narrated chapter, that far into it', async () => {
    const { overlay, events } = twoChapters()
    await overlay.start(0)
    audio().loaded()
    audio().playTo(5)

    await overlay.seekBy(10)
    audio().loaded()

    // 15 s is 5.1 s past the end of c1 (9.9 s).
    expect(audio().currentTime).toBeCloseTo(5.1)
    expect(fragment(events.highlight.at(-1))).toBe('c2-s1-w0')
    expect(events.highlight.at(-1)?.sectionIndex).toBe(1)
  })

  it('ends the book when the skip goes past its last word', async () => {
    const { overlay, events } = twoChapters()
    await overlay.start(1)
    audio().loaded()
    audio().playTo(5)

    await overlay.seekBy(10)

    expect(events.state.at(-1)).toBe('ended')
  })

  it('counts every clip of a chapter that has several audio files', async () => {
    const pars = [0, 1, 2, 3]
      .map(
        (n) =>
          `<par><text src="c1.xhtml#p${n}"/><audio src="${n < 2 ? 'a.mp4' : 'b.mp4'}" clipBegin="${(n % 2) * 6}s" clipEnd="${(n % 2) * 6 + 6}s"/></par>`,
      )
      .join('')
    const { overlay, events } = makeBook([
      { name: 'c1', smil: `<?xml version="1.0"?><smil xmlns="http://www.w3.org/ns/SMIL"><body>${pars}</body></smil>` },
    ])
    await overlay.start(0)
    audio().loaded()
    audio().playTo(4)

    await overlay.seekBy(10)
    audio().loaded()

    // a.mp4 holds the first 12 s of the chapter: 14 s is 2 s into b.mp4.
    expect(audio().currentTime).toBe(2)
    expect(fragment(events.highlight.at(-1))).toBe('p2')
  })

  it('keeps a paused narration paused and moves its place', async () => {
    const { overlay, events } = longChapter()
    await overlay.start(0)
    audio().loaded()
    audio().playTo(1)
    overlay.pause()

    await overlay.seekBy(10)

    expect(audio().paused).toBe(true)
    expect(events.state.at(-1)).toBe('paused')
    expect(fragment(events.highlight.at(-1))).toBe('c1-s0-w22')

    overlay.resume()
    expect(audio().paused).toBe(false)
    expect(audio().currentTime).toBe(11)
  })

  it('reports the new place while the audio of a paused skip has not loaded yet', async () => {
    const { overlay, events } = twoChapters()
    await overlay.start(0)
    audio().loaded()
    audio().playTo(5)
    overlay.pause()
    events.progress.length = 0

    await overlay.seekBy(10)

    expect(events.progress.at(-1)).toMatchObject({ sectionIndex: 1, position: expect.closeTo(5.1) })
  })

  it('adds up two skips made before the first one landed', async () => {
    const { overlay, events } = longChapter()
    await overlay.start(0)
    audio().loaded()
    audio().playTo(1)

    void overlay.seekBy(10)
    await overlay.seekBy(10)

    expect(audio().currentTime).toBe(21)
    expect(fragment(events.highlight.at(-1))).toBe('c1-s1-w12')
  })

  it('adds up two skips into a chapter whose audio has not loaded yet', async () => {
    const { overlay } = twoChapters()
    await overlay.start(0)
    audio().loaded()
    audio().playTo(5)
    overlay.pause()

    void overlay.seekBy(10)
    await overlay.seekBy(2)
    audio().loaded()

    expect(audio().currentTime).toBeCloseTo(7.1)
  })

  it('goes on from where narration really is once playback carried on after a skip', async () => {
    const { overlay } = longChapter()
    await overlay.start(0)
    audio().loaded()

    await overlay.seekBy(10)
    audio().playTo(15)
    await overlay.seekBy(-10)

    expect(audio().currentTime).toBe(5)
  })

  it('drops a skip still waiting when narration stops or moves elsewhere', async () => {
    const { overlay, events } = longChapter()
    await overlay.start(0)
    audio().loaded()
    audio().playTo(1)

    const skipping = overlay.seekBy(10)
    overlay.stop()
    await skipping
    expect(audio().seeks).not.toContain(11)

    await overlay.start(0)
    audio().loaded()
    const skippingAgain = overlay.seekBy(10)
    await overlay.start(0, (item: { text: string }) => item.text.endsWith('#c1-s0-w3'))
    await skippingAgain
    expect(fragment(events.highlight.at(-1))).toBe('c1-s0-w3')
  })

  it('brings narration back, paused, 10 s before the end once the book has ended', async () => {
    const { overlay, events } = longChapter()
    await overlay.start(0)
    audio().loaded()
    audio().playTo(29.95)
    await flush()
    expect(events.state.at(-1)).toBe('ended')

    await overlay.seekBy(10)
    expect(events.state.at(-1)).toBe('ended')

    await overlay.seekBy(-10)
    audio().loaded()

    expect(events.state.at(-1)).toBe('paused')
    expect(audio().paused).toBe(true)
    expect(audio().currentTime).toBeCloseTo(19.9)
    expect(fragment(events.highlight.at(-1))).toBe('c1-s1-w9')
  })

  it('lets a tap move narration after a skip, and a skip go on from the tapped place', async () => {
    const { overlay, events } = longChapter()
    await overlay.start(0)
    audio().loaded()
    audio().playTo(1)

    await overlay.seekBy(10)
    await overlay.start(0, (item: { text: string }) => item.text.endsWith('#c1-s0-w3'))
    expect(fragment(events.highlight.at(-1))).toBe('c1-s0-w3')
    expect(audio().currentTime).toBe(1.5)

    await overlay.seekBy(5)
    expect(audio().currentTime).toBe(6.5)
    expect(fragment(events.highlight.at(-1))).toBe('c1-s0-w13')
  })

  it('keeps the last chapter as the place of an end reached by a skip, so back 10 s goes from there', async () => {
    const { overlay, events } = makeBook([
      { name: 'c1', smil: wordSmil('c1', 'a.mp4', [20]) },
      { name: 'c2', smil: wordSmil('c2', 'b.mp4', [10]) },
    ])
    await overlay.start(0)
    audio().loaded()
    audio().playTo(9)

    await overlay.seekBy(10)
    expect(events.state.at(-1)).toBe('ended')

    await overlay.seekBy(-10)
    audio().loaded()

    // The book ends at 4.9 s into c2: 10 s before is 5.1 s before the end of c1 (9.9 s), 4.8 s.
    expect(audio().currentTime).toBeCloseTo(4.8)
    expect(fragment(events.highlight.at(-1))).toBe('c1-s0-w9')
  })

  it('retries a skip whose audio could not be read at the time it was going to, not at its word', async () => {
    const { overlay, loadBlob, events } = twoChapters()
    let offline = true
    loadBlob.mockImplementation(async (src) => (offline && src === 'OPS/b.mp4' ? (null as unknown as Blob) : new Blob([src])))
    await overlay.start(0)
    audio().loaded()
    audio().playTo(5.2)

    await overlay.seekBy(10)
    expect(events.error.map((e) => e.code)).toEqual(['load'])

    offline = false
    overlay.resume()
    await flush()
    audio().loaded()

    expect(audio().currentTime).toBeCloseTo(5.3)
  })

  it('replays an audio file that failed to decode at the time it was going to', async () => {
    const { overlay } = twoChapters()
    await overlay.start(0)
    audio().loaded()
    audio().playTo(5.2)

    await overlay.seekBy(10)
    audio().dispatchEvent(new Event('error'))
    overlay.resume()
    await flush()
    audio().loaded()

    expect(audio().currentTime).toBeCloseTo(5.3)
  })

  it('measures a chapter whose clip has no end from the length the book gives it', async () => {
    const open = `<?xml version="1.0"?><smil xmlns="http://www.w3.org/ns/SMIL"><body><par><text src="c1.xhtml#p0"/><audio src="a.mp4" clipBegin="0s"/></par></body></smil>`
    const { book, overlay, events } = makeBook([
      { name: 'c1', smil: open },
      { name: 'c2', smil: wordSmil('c2', 'b.mp4', [10]) },
    ])
    book.media = { durations: { c1_overlay: 30 } }
    await overlay.start(1)
    audio().loaded()
    audio().playTo(3)

    await overlay.seekBy(-10)
    audio().loaded()

    expect(audio().currentTime).toBeCloseTo(23)
    expect(fragment(events.highlight.at(-1))).toBe('p0')
  })

  it('drops a skip still waiting when Next replaced the move it waited for', async () => {
    const { overlay, loadBlob, events } = makeBook([
      { name: 'c1', smil: wordSmil('c1', 'a.mp4', [10, 10, 10]) },
      { name: 'c2', smil: wordSmil('c2', 'b.mp4', [10, 10, 10]) },
    ])
    let release!: () => void
    const opening = new Promise<void>((resolve) => (release = resolve))
    loadBlob.mockImplementation(async (src) => {
      if (src === 'OPS/b.mp4') await opening
      return new Blob([src])
    })
    await overlay.start(0)
    audio().loaded()
    audio().playTo(5)

    const first = overlay.seekBy(10)
    const queued = overlay.seekBy(1)
    await flush()
    overlay.next()
    release()
    await first
    await queued
    await flush()
    audio().loaded()

    expect(fragment(events.highlight.at(-1))).toBe('c2-s1-w0')
    expect(audio().currentTime).toBe(5)
  })

  it('reports the finished clock of the last chapter when a skip ends the book', async () => {
    const { overlay, events } = makeBook([
      { name: 'c1', smil: wordSmil('c1', 'a.mp4', [20]) },
      { name: 'c2', smil: wordSmil('c2', 'b.mp4', [10]) },
    ])
    await overlay.start(0)
    audio().loaded()
    audio().playTo(9)

    await overlay.seekBy(10)

    expect(events.state.at(-1)).toBe('ended')
    expect(events.progress.at(-1)).toMatchObject({ sectionIndex: 1, position: expect.closeTo(4.9), duration: expect.closeTo(4.9) })
  })

  it('goes on from the exact time a failed skip aimed at, not its word, on the next skip', async () => {
    const { overlay, loadBlob } = makeBook([
      { name: 'c1', smil: wordSmil('c1', 'a.mp4', [10, 10]) },
      { name: 'c2', smil: wordSmil('c2', 'b.mp4', [30, 30]) },
    ])
    let offline = true
    loadBlob.mockImplementation(async (src) => (offline && src === 'OPS/b.mp4' ? (null as unknown as Blob) : new Blob([src])))
    await overlay.start(0)
    audio().loaded()
    audio().playTo(5.2)
    overlay.pause()

    await overlay.seekBy(10)
    offline = false
    await overlay.seekBy(10)
    audio().loaded()

    // The failed skip aimed at 5.3 s of c2 (inside the word starting at 5.0 s): the next one lands at 15.3 s.
    expect(audio().currentTime).toBeCloseTo(15.3)
  })
})

describe('foliate MediaOverlay engine: whether a section narrates a place', () => {
  installFakeMedia()

  const book = () =>
    makeBook([
      { name: 'c1', smil: wordSmil('c1', 'a.mp4', [3]) },
      { name: 'c2', smil: null },
      { name: 'c3', smil: wordSmil('c3', 'b.mp4', [3]) },
    ])

  it('answers for the narrated chapter and for another one, without moving narration', async () => {
    const { overlay, events } = book()
    await overlay.start(0)
    audio().loaded()
    const highlights = events.highlight.length

    expect(await overlay.narrates(0, (item: { text: string }) => item.text.endsWith('#c1-s0-w2'))).toBe(true)
    expect(await overlay.narrates(2, (item: { text: string }) => item.text.endsWith('#c3-s0-w1'))).toBe(true)
    expect(await overlay.narrates(0, () => false)).toBe(false)

    expect(events.highlight.length).toBe(highlights)
    expect(audio().paused).toBe(false)
  })

  it('says no for a chapter without narration and leaves an ended book ended', async () => {
    const { overlay, events } = book()
    await overlay.start(2)
    audio().loaded()
    audio().playTo(1.5)
    await flush()
    expect(events.state.at(-1)).toBe('ended')

    expect(await overlay.narrates(1, () => true)).toBe(false)
    expect(events.state.at(-1)).toBe('ended')
  })
})
