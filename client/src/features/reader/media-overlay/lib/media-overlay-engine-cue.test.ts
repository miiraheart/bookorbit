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

  it('says where the cued place stands before anything loads', async () => {
    const { overlay, loadBlob } = book()
    expect(overlay.place()).toBeNull()
    await overlay.cue(0, (item: { text: string }) => item.text.endsWith('#c1-s1-w0'))

    expect(overlay.place()).toMatchObject({ sectionIndex: 0, position: 5, duration: expect.closeTo(9.9, 5) })
    expect(loadBlob).not.toHaveBeenCalled()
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
})
