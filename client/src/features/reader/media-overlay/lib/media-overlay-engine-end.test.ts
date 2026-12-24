import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { audio, fragment, installFakeMedia, makeBook, wordSmil } from './media-overlay-engine.fixture'

// wordSmil writes one word every 0.5 s, each 0.4 s long: ten words end at 4.9 s.
const settle = () => vi.advanceTimersByTimeAsync(0)

describe('foliate MediaOverlay engine: a file whose playback stops short of its end', () => {
  installFakeMedia()

  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'],
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('ends the book when the last file stops moving just before its end and never says it ended', async () => {
    const { overlay, events } = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [10]) }])
    await overlay.start(0)
    audio().loaded(5)
    audio().playTo(4.6)

    await vi.advanceTimersByTimeAsync(2000)

    expect(events.state.at(-1)).toBe('ended')
  })

  it('goes on to the next chapter when a file stops moving just before its end', async () => {
    const { overlay, events } = makeBook([
      { name: 'c1', smil: wordSmil('c1', 'a.mp4', [10]) },
      { name: 'c2', smil: wordSmil('c2', 'b.mp4', [10]) },
    ])
    await overlay.start(0)
    audio().loaded(5)
    audio().playTo(4.6)

    await vi.advanceTimersByTimeAsync(2000)
    await settle()

    expect(fragment(events.highlight.at(-1))).toBe('c2-s0-w0')
    expect(events.state).not.toContain('ended')
  })

  it('waits on a file that stops moving in the middle (a slow network), however long', async () => {
    const { overlay, events } = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [10]) }])
    await overlay.start(0)
    audio().loaded(5)
    audio().playTo(2)

    await vi.advanceTimersByTimeAsync(10_000)

    expect(events.state).not.toContain('ended')
    expect(fragment(events.highlight.at(-1))).toBe('c1-s0-w4')
  })

  it('leaves a narration paused near the end alone', async () => {
    const { overlay, events } = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [10]) }])
    await overlay.start(0)
    audio().loaded(5)
    audio().playTo(4.6)
    overlay.pause()

    await vi.advanceTimersByTimeAsync(5000)

    expect(events.state.at(-1)).toBe('paused')
  })

  it('does not end a file that is still moving slowly towards its end', async () => {
    const { overlay, events } = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [10]) }])
    await overlay.start(0)
    audio().loaded(5)

    for (const time of [4.2, 4.4, 4.6, 4.8]) {
      audio().playTo(time)
      await vi.advanceTimersByTimeAsync(1000)
    }

    expect(events.state).not.toContain('ended')
  })

  it('waits on a stop near the end of a chapter whose file carries on with the next chapter', async () => {
    const { overlay, events } = makeBook([
      { name: 'c1', smil: wordSmil('c1', 'a.mp4', [10]) },
      { name: 'c2', smil: wordSmil('c2', 'a.mp4', [10], 5) },
    ])
    await overlay.start(0)
    audio().loaded(600)
    await vi.advanceTimersByTimeAsync(0)
    audio().playTo(4.1)

    await vi.advanceTimersByTimeAsync(5000)

    expect(fragment(events.highlight.at(-1))).toBe('c1-s0-w8')
  })

  it('waits on such a stop while the timing of the next chapter is still loading', async () => {
    const first = wordSmil('c1', 'a.mp4', [10])
    const second = wordSmil('c2', 'a.mp4', [10], 5)
    let arrive!: (smil: string) => void
    const loading = new Promise<string>((resolve) => (arrive = resolve))
    const { overlay, events } = makeBook(
      [
        { name: 'c1', smil: first },
        { name: 'c2', smil: second },
      ],
      (src) => (src.endsWith('c1.smil') ? Promise.resolve(first) : loading),
    )
    await overlay.start(0)
    audio().loaded(600)
    audio().playTo(4.1)

    await vi.advanceTimersByTimeAsync(3000)
    arrive(second)
    await vi.advanceTimersByTimeAsync(3000)

    expect(fragment(events.highlight.at(-1))).toBe('c1-s0-w8')
  })

  it('says so, instead of waiting for good, when the timing of the next chapter could not be loaded', async () => {
    const first = wordSmil('c1', 'a.mp4', [10])
    const { overlay, events } = makeBook(
      [
        { name: 'c1', smil: first },
        { name: 'c2', smil: '' },
      ],
      (src) => Promise.resolve(src.endsWith('c1.smil') ? first : null),
    )
    await overlay.start(0)
    audio().loaded(600)
    audio().playTo(4.6)

    await vi.advanceTimersByTimeAsync(2000)

    expect(events.error.at(-1)?.code).toBe('load')
    expect(events.state.at(-1)).toBe('paused')
  })

  it('waits while a seek near the end is still under way, and counts the stop from its end', async () => {
    const { overlay, events } = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [10]) }])
    await overlay.start(0)
    audio().loaded(5)
    audio().playTo(4.6)
    let seeking = true
    Object.defineProperty(audio(), 'seeking', { configurable: true, get: () => seeking })

    await vi.advanceTimersByTimeAsync(5000)
    expect(events.state).not.toContain('ended')

    seeking = false
    await vi.advanceTimersByTimeAsync(1400)
    expect(events.state).not.toContain('ended')
    await vi.advanceTimersByTimeAsync(200)
    expect(events.state.at(-1)).toBe('ended')
  })

  it('ends on the last clip when the file states no length', async () => {
    const { overlay, events } = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [10]) }])
    await overlay.start(0)
    audio().loaded(Infinity)
    audio().playTo(4.6)

    await vi.advanceTimersByTimeAsync(2000)

    expect(events.state.at(-1)).toBe('ended')
  })

  it('ends on the stated file length when it is shorter than the clips say', async () => {
    const { overlay, events } = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [10]) }])
    await overlay.start(0)
    audio().loaded(3.6)
    audio().playTo(3.2)

    await vi.advanceTimersByTimeAsync(2000)

    expect(events.state.at(-1)).toBe('ended')
  })

  it('waits on a stop just more than a second before both ends', async () => {
    const { overlay, events } = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [10]) }])
    await overlay.start(0)
    audio().loaded(5)
    audio().playTo(3.7)

    await vi.advanceTimersByTimeAsync(10_000)

    expect(events.state).not.toContain('ended')
  })

  it('counts the stop from the last movement: 1.4 s still does not end, 1.6 s does', async () => {
    const { overlay, events } = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [10]) }])
    await overlay.start(0)
    audio().loaded(5)
    audio().playTo(4.5)
    await vi.advanceTimersByTimeAsync(1400)
    audio().playTo(4.6)
    await vi.advanceTimersByTimeAsync(1400)
    expect(events.state).not.toContain('ended')

    await vi.advanceTimersByTimeAsync(200)
    expect(events.state.at(-1)).toBe('ended')
  })

  it('leaves no timer running once paused, stopped or ended', async () => {
    const book = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [10]) }])
    await book.overlay.start(0)
    audio().loaded(5)
    audio().playTo(1)
    book.overlay.pause()
    expect(vi.getTimerCount()).toBe(0)

    const stopped = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [10]) }])
    await stopped.overlay.start(0)
    audio().loaded(5)
    audio().playTo(1)
    stopped.overlay.stop()
    expect(vi.getTimerCount()).toBe(0)

    const other = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [10]) }])
    await other.overlay.start(0)
    audio().loaded(5)
    audio().playTo(4.6)
    await vi.advanceTimersByTimeAsync(2000)
    expect(other.events.state.at(-1)).toBe('ended')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('notices the stop while the page is hidden, where animation frames never come', async () => {
    const raf = globalThis.requestAnimationFrame
    let frames = 0
    globalThis.requestAnimationFrame = () => ++frames
    try {
      const { overlay, events } = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [10]) }])
      await overlay.start(0)
      audio().loaded(5)
      audio().playTo(4.6)

      await vi.advanceTimersByTimeAsync(3000)

      expect(events.state.at(-1)).toBe('ended')
    } finally {
      globalThis.requestAnimationFrame = raf
    }
  })

  it('notices the stop when the page gives no animation frames at all', async () => {
    const raf = globalThis.requestAnimationFrame
    // @ts-expect-error a hidden page gives no animation frames
    globalThis.requestAnimationFrame = undefined
    try {
      const { overlay, events } = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [10]) }])
      await overlay.start(0)
      audio().loaded(5)
      audio().playTo(4.6)

      await vi.advanceTimersByTimeAsync(3000)

      expect(events.state.at(-1)).toBe('ended')
    } finally {
      globalThis.requestAnimationFrame = raf
    }
  })
})
