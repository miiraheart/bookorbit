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

  it('notices the stop while the page is hidden, with no animation frames', async () => {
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
