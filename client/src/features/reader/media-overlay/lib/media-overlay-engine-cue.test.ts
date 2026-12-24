import { describe, expect, it } from 'vitest'
import { FakeAudio, audio, flush, fragment, installFakeMedia, makeBook, wordSmil } from './media-overlay-engine.fixture'

const book = () =>
  makeBook([
    { name: 'c1', smil: wordSmil('c1', 'a.mp4', [10, 10]) },
    { name: 'c2', smil: null },
    { name: 'c3', smil: wordSmil('c3', 'b.mp4', [10, 10]) },
  ])

describe('foliate MediaOverlay engine: cueing a place without playing', () => {
  installFakeMedia()

  it('sets the place paused, loading and lighting nothing', async () => {
    const { overlay, loadBlob, events } = book()

    expect(await overlay.cue(0, (item: { text: string }) => item.text.endsWith('#c1-s1-w0'))).toBe(true)

    expect(loadBlob).not.toHaveBeenCalled()
    expect(FakeAudio.instances.every((a) => a.plays === 0)).toBe(true)
    expect(events.highlight).toEqual([])
    expect(events.state).toEqual(['paused'])
  })

  it('plays from the cued place on Play', async () => {
    const { overlay, events } = book()
    await overlay.cue(0, (item: { text: string }) => item.text.endsWith('#c1-s1-w0'))

    expect(overlay.resume()).toBe(true)
    await flush()
    audio().loaded()

    expect(fragment(events.highlight.at(-1))).toBe('c1-s1-w0')
    expect(audio().currentTime).toBe(5)
    expect(audio().paused).toBe(false)
  })

  it('skips 10 s from the cued place and stays paused', async () => {
    const { overlay, events } = book()
    await overlay.cue(0, (item: { text: string }) => item.text.endsWith('#c1-s0-w2'))

    await overlay.seekBy(5)
    audio().loaded()

    expect(audio().currentTime).toBe(6)
    expect(fragment(events.highlight.at(-1))).toBe('c1-s1-w2')
    expect(audio().paused).toBe(true)
  })

  it('falls back to the first narrated item of the chapter, then of the next narrated chapter', async () => {
    const { overlay } = book()
    expect(await overlay.cue(0, () => false)).toBe(true)
    expect(overlay.resume()).toBe(true)
    await flush()
    expect(audio().sources.length).toBe(1)

    const other = book()
    expect(await other.overlay.cue(1)).toBe(true)
    other.overlay.resume()
    await flush()
    expect(fragment(other.events.highlight.at(-1))).toBe('c3-s0-w0')
  })

  it('cues nothing in a book with no narration from there on', async () => {
    const { overlay, events } = makeBook([
      { name: 'c1', smil: wordSmil('c1', 'a.mp4', [2]) },
      { name: 'c2', smil: null },
    ])
    expect(await overlay.cue(1)).toBe(false)
    expect(events.state).toEqual([])
  })

  it('plays from the new place on Play when a paused session is cued again in the audio file already loaded', async () => {
    const { overlay, events } = makeBook([
      { name: 'c1', smil: wordSmil('c1', 'a.mp4', [10, 10]) },
      { name: 'c2', smil: wordSmil('c2', 'a.mp4', [10, 10], 10) },
    ])
    await overlay.start(0)
    await flush()
    audio().loaded()
    audio().playTo(1.1)
    overlay.pause()
    const plays = audio().plays

    expect(await overlay.cue(1)).toBe(true)
    expect(audio().plays).toBe(plays)
    expect(audio().paused).toBe(true)

    expect(overlay.resume()).toBe(true)
    await flush()
    if (audio().readyState === 0) audio().loaded()

    expect(fragment(events.highlight.at(-1))).toBe('c2-s0-w0')
    expect(audio().currentTime).toBe(10)
    expect(audio().paused).toBe(false)
  })

  it('tells the new place of an open session, without asking the page to go there', async () => {
    const { overlay, events } = book()
    await overlay.start(0)
    await flush()
    audio().loaded()
    overlay.pause()
    events.progress.length = 0

    await overlay.cue(2, (item: { text: string }) => item.text.endsWith('#c3-s1-w0'))

    expect(events.unhighlight.length).toBeGreaterThan(0)
    expect(events.highlight.at(-1)).toMatchObject({ text: 'OPS/c3.xhtml#c3-s1-w0', sectionIndex: 2, still: true })
    expect(events.progress.at(-1)).toMatchObject({ sectionIndex: 2, position: 5 })
    expect(audio().sources).toHaveLength(1)

    overlay.resume()
    await flush()
    audio().loaded()
    expect(events.highlight.at(-1)).toMatchObject({ text: 'OPS/c3.xhtml#c3-s1-w0', still: false })
    expect(audio().currentTime).toBe(5)
  })

  it('goes on playing from the new place when Play was pressed before it was found', async () => {
    const { overlay, events } = book()
    await overlay.start(0)
    await flush()
    audio().loaded()
    overlay.pause()

    const cueing = overlay.cue(2)
    const [lit, plays] = [events.highlight.length, audio().plays]
    expect(overlay.resume()).toBe(false)
    expect(audio().plays).toBe(plays)
    expect(await cueing).toBe(true)
    expect(events.highlight.slice(lit).every((detail) => fragment(detail) === 'c3-s0-w0')).toBe(true)
    await flush()
    audio().loaded()

    expect(fragment(events.highlight.at(-1))).toBe('c3-s0-w0')
    expect(audio().paused).toBe(false)
    expect(events.state.at(-1)).toBe('playing')
  })

  it('goes onward to the next narrated chapter, never back, when nothing is narrated after the place', async () => {
    const { overlay, events } = book()
    await overlay.start(0)
    await flush()
    audio().loaded()
    overlay.pause()

    expect(await overlay.cue(0, () => false, true)).toBe(true)
    expect(fragment(events.highlight.at(-1))).toBe('c3-s0-w0')
  })

  it('keeps the open session where it was when nothing is narrated from there on', async () => {
    const { overlay, events } = book()
    await overlay.start(0)
    await flush()
    audio().loaded()
    audio().playTo(1.1)
    overlay.pause()

    expect(await overlay.cue(2, () => false, true)).toBe(false)
    overlay.resume()

    expect(fragment(events.highlight.at(-1))).toBe('c1-s0-w2')
    expect(audio().currentTime).toBe(1.1)
  })

  it('skips on from the new place when the skip is pressed before it was found', async () => {
    const { overlay, events } = book()
    await overlay.start(0)
    await flush()
    audio().loaded()
    overlay.pause()

    const cueing = overlay.cue(2)
    const skipping = overlay.seekBy(5)
    expect(await cueing).toBe(true)
    await skipping
    audio().loaded()

    expect(fragment(events.highlight.at(-1))).toBe('c3-s1-w0')
    expect(audio().paused).toBe(true)
  })

  it('stays ended, so Play still starts the book over, when nothing is narrated from the chosen place on', async () => {
    const { overlay, events } = makeBook([
      { name: 'c1', smil: wordSmil('c1', 'a.mp4', [2]) },
      { name: 'c2', smil: null },
    ])
    await overlay.start(0)
    await flush()
    audio().loaded()
    audio().playTo(1)
    await flush()
    expect(events.state.at(-1)).toBe('ended')

    expect(await overlay.cue(1, undefined, true)).toBe(false)

    expect(events.state.at(-1)).toBe('ended')
  })

  it('opens again, paused at the new place, when a chapter is chosen after the end of the book', async () => {
    const { overlay, events } = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [2]) }])
    await overlay.start(0)
    await flush()
    audio().loaded()
    audio().playTo(1)
    await flush()

    expect(await overlay.cue(0, undefined, true)).toBe(true)
    expect(events.state.at(-1)).toBe('paused')
    expect(overlay.resume()).toBe(true)
    await flush()
    audio().loaded()
    expect(fragment(events.highlight.at(-1))).toBe('c1-s0-w0')
    expect(audio().paused).toBe(false)
  })

  it('waits for a filter on its way, and leaves narration alone when there is none or a later move came', async () => {
    const { overlay, events } = book()
    await overlay.start(0)
    await flush()
    audio().loaded()
    audio().playTo(1.1)
    overlay.pause()

    expect(await overlay.cue(2, Promise.resolve(null), true)).toBe(false)
    expect(audio().currentTime).toBe(1.1)

    let arrive = (_filter: () => boolean) => {}
    const late = overlay.cue(2, new Promise<() => boolean>((resolve) => (arrive = resolve)), true)
    const tapped = overlay.start(0, (item: { text: string }) => item.text.endsWith('#c1-s1-w0'))
    arrive(() => true)

    expect(await late).toBe(false)
    expect(await tapped).toBe(true)
    expect(fragment(events.highlight.at(-1))).toBe('c1-s1-w0')
    expect(audio().currentTime).toBe(5)
  })
})
