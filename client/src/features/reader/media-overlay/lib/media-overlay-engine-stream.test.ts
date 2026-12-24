import { afterEach, describe, expect, it, vi } from 'vitest'
import { FakeAudio, audio, flush, installFakeMedia, makeBook, wordSmil } from './media-overlay-engine.fixture'

const chapters = [
  { name: 'c1', smil: wordSmil('c1', 'a.mp4', [10, 10]) },
  { name: 'c2', smil: wordSmil('c2', 'b.mp4', [10, 10]) },
]
const url = (src: string) => `/api/v1/epub/7/media-overlay/file/${src}?fileId=9`
const LARGE = 30 * 1024 * 1024

function streamedBook(
  sizes: Record<string, number> = {},
  book: { chapters: typeof chapters; loadText?: (src: string) => Promise<string | null> } = { chapters },
) {
  const prepareMedia = vi.fn<() => Promise<void>>(async () => {})
  const recoverMedia = vi.fn<() => Promise<void>>(async () => {})
  const warmMedia = vi.fn<(src: string, signal: AbortSignal) => Promise<void>>(async () => {})
  const made = makeBook(book.chapters, book.loadText, {
    getMediaUrl: url,
    prepareMedia,
    recoverMedia,
    warmMedia,
    getSize: (src) => sizes[src] ?? LARGE,
  })
  return { ...made, prepareMedia, recoverMedia, warmMedia }
}

type Overlay = ReturnType<typeof streamedBook>['overlay']
const audioLoads = (loadBlob: { mock: { calls: [string][] } }) => loadBlob.mock.calls.filter(([src]) => src.endsWith('.mp4'))
const settle = async () => {
  for (let i = 0; i < 4; i++) await flush()
}

describe('foliate MediaOverlay engine: narration streamed by range', () => {
  installFakeMedia()
  afterEach(() => vi.useRealTimers())

  it('plays a large file from its URL after a sign-in check, and only warms the next one', async () => {
    const { overlay, loadBlob, prepareMedia, warmMedia } = streamedBook()
    await overlay.start(0)
    expect(audio().src).toBe(url('OPS/a.mp4'))
    expect(prepareMedia).toHaveBeenCalledTimes(1)
    await settle()
    expect(warmMedia.mock.calls.map(([src]) => src)).toEqual(['OPS/b.mp4'])
    audio().loaded()
    audio().playTo(10.4)
    audio().dispatchEvent(new Event('ended'))
    await settle()
    expect(audio().sources.at(-1)).toBe(url('OPS/b.mp4'))
    expect(prepareMedia).toHaveBeenCalledTimes(2)
    expect(audioLoads(loadBlob)).toEqual([])
    expect(URL.createObjectURL).not.toHaveBeenCalled()
  })

  it('downloads and fetches ahead a small file, and revokes its blob when a streamed file follows', async () => {
    const { overlay, loadBlob } = streamedBook({ 'OPS/a.mp4': 1024 })
    await overlay.start(0)
    expect(audio().src).toBe('blob:1')
    expect(audioLoads(loadBlob).map(([src]) => src)).toEqual(['OPS/a.mp4'])
    audio().loaded()
    audio().playTo(10.4)
    audio().dispatchEvent(new Event('ended'))
    await settle()
    expect(audio().src).toBe(url('OPS/b.mp4'))
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:1')
  })

  it('does not set a stale source when a newer move replaced it during the sign-in check', async () => {
    let release!: () => void
    const { overlay, prepareMedia } = streamedBook()
    prepareMedia.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)))
    const first = overlay.start(0)
    await flush()
    overlay.stop()
    release()
    await first
    expect(FakeAudio.instances.flatMap((element) => element.sources)).not.toContain(url('OPS/a.mp4'))
  })

  it('streams again at the same time after a forced sign-in when a stream fails while playing', async () => {
    const { overlay, recoverMedia, events, loadBlob } = streamedBook()
    await overlay.start(0)
    audio().loaded()
    audio().playTo(5.2)
    audio().fail()
    await settle()
    expect(recoverMedia).toHaveBeenCalledTimes(1)
    expect(audio().src).toBe(url('OPS/a.mp4'))
    audio().loaded()
    expect(audio().currentTime).toBeCloseTo(5.2)
    expect(events.error).toEqual([])
    expect(events.state).not.toContain('paused')
    expect(audioLoads(loadBlob)).toEqual([])
  })

  it('downloads the file at the same time when its stream fails twice, and reports only a failed download', async () => {
    const { overlay, events, loadBlob } = streamedBook()
    await overlay.start(0)
    audio().loaded()
    audio().playTo(5.2)
    audio().fail()
    await settle()
    audio().fail()
    await settle()
    expect(audio().src).toBe('blob:1')
    expect(audioLoads(loadBlob).map(([src]) => src)).toContain('OPS/a.mp4')
    audio().loaded()
    expect(audio().currentTime).toBeCloseTo(5.2)
    expect(events.error).toEqual([])
    audio().fail()
    await settle()
    expect(events.error.map((error) => error.code)).toEqual(['load'])
  })

  it('ignores the play() rejection that comes with a failed stream, even when it lands before the error event', async () => {
    const { overlay, events, recoverMedia } = streamedBook()
    await overlay.start(0)
    audio().loaded()
    audio().playTo(3)
    FakeAudio.refusePlay = 'NotSupportedError'
    overlay.pause()
    overlay.resume()
    await flush()
    expect(audio().plays).toBe(2)
    audio().fail()
    FakeAudio.refusePlay = null
    await settle()
    expect(events.error).toEqual([])
    expect(events.state.at(-1)).not.toBe('paused')
    expect(recoverMedia).toHaveBeenCalledTimes(1)
    expect(audio().src).toBe(url('OPS/a.mp4'))
  })

  it('fetches nothing for a stream that fails while paused, until Play', async () => {
    const { overlay, loadBlob, recoverMedia } = streamedBook()
    await overlay.start(0)
    audio().loaded()
    audio().playTo(4)
    overlay.pause()
    const before = audio().sources.length
    audio().fail()
    await settle()
    expect(audio().sources.length).toBe(before)
    expect(recoverMedia).not.toHaveBeenCalled()
    expect(audioLoads(loadBlob)).toEqual([])
    overlay.resume()
    await settle()
    expect(audio().src).toBe(url('OPS/a.mp4'))
    audio().loaded()
    expect(audio().currentTime).toBeCloseTo(4)
  })

  it('does not download again for a file that cannot be decoded', async () => {
    const { overlay, loadBlob, events } = streamedBook()
    await overlay.start(0)
    audio().loaded()
    audio().fail(3)
    await settle()
    expect(audioLoads(loadBlob)).toEqual([])
    expect(events.error.map((error) => error.code)).toEqual(['load'])
  })

  it('treats a stream whose data stopped coming for too long as failed', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { overlay, recoverMedia } = streamedBook()
    const started = overlay.start(0)
    await vi.advanceTimersByTimeAsync(0)
    await started
    audio().loaded()
    audio().playTo(2)
    audio().dispatchEvent(new Event('progress'))
    audio().dispatchEvent(new Event('waiting'))
    await vi.advanceTimersByTimeAsync(7_000)
    expect(recoverMedia).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(recoverMedia).toHaveBeenCalledTimes(1)
  })

  it('waits out a slow first byte instead of refreshing and downloading the file', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { overlay, recoverMedia, loadBlob } = streamedBook()
    const started = overlay.start(0)
    await vi.advanceTimersByTimeAsync(0)
    await started
    audio().dispatchEvent(new Event('waiting'))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(recoverMedia).not.toHaveBeenCalled()
    expect(audioLoads(loadBlob)).toEqual([])
    expect(audio().src).toBe(url('OPS/a.mp4'))
  })

  it('keeps a slow link that still sends data, and treats it as failed only once the data stops', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { overlay, recoverMedia } = streamedBook()
    const started = overlay.start(0)
    await vi.advanceTimersByTimeAsync(0)
    await started
    audio().loaded()
    audio().dispatchEvent(new Event('waiting'))
    for (let i = 0; i < 6; i++) {
      audio().dispatchEvent(new Event('progress'))
      await vi.advanceTimersByTimeAsync(5_000)
    }
    expect(recoverMedia).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(4_000)
    expect(recoverMedia).toHaveBeenCalledTimes(1)
  })

  it('renews the sign-in before a streamed file asks for data again on Play', async () => {
    let release!: () => void
    const { overlay, prepareMedia } = streamedBook()
    await overlay.start(0)
    audio().loaded()
    overlay.pause()
    const plays = audio().plays
    prepareMedia.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)))
    expect(overlay.resume()).toBe(true)
    await settle()
    expect(prepareMedia).toHaveBeenCalledTimes(2)
    expect(audio().plays).toBe(plays)
    release()
    await settle()
    expect(audio().plays).toBe(plays + 1)
  })

  it('keeps the failed time for Play while the sign-in refresh of a failed stream is still on its way', async () => {
    let release!: () => void
    const { overlay, recoverMedia } = streamedBook()
    recoverMedia.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)))
    await overlay.start(0)
    audio().loaded()
    audio().playTo(5.2)
    audio().fail()
    await flush()
    overlay.pause()
    overlay.resume()
    await settle()
    release()
    await settle()
    expect(audio().src).toBe(url('OPS/a.mp4'))
    audio().loaded()
    expect(audio().currentTime).toBeCloseTo(5.2)
  })

  it('skips from the failed time while the sign-in refresh of a failed stream is still on its way', async () => {
    let release!: () => void
    const { overlay, recoverMedia } = streamedBook()
    recoverMedia.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)))
    await overlay.start(0)
    audio().loaded()
    audio().playTo(5.2)
    audio().fail()
    await flush()
    await overlay.seekBy(1)
    await settle()
    release()
    await settle()
    audio().loaded()
    expect(audio().currentTime).toBeCloseTo(6.2)
  })

  it.each([
    {
      move: 'a stop and a new start',
      run: (overlay: Overlay) => {
        overlay.stop()
        return overlay.start(0)
      },
    },
    { move: 'a tap', run: (overlay: Overlay) => overlay.start(0) },
    { move: 'a skip', run: (overlay: Overlay) => overlay.seekBy(2) },
  ])('counts a stream failure after $move as a first one again', async ({ run }) => {
    const { overlay, recoverMedia, loadBlob } = streamedBook()
    await overlay.start(0)
    audio().loaded()
    audio().playTo(3)
    audio().fail()
    await settle()
    expect(recoverMedia).toHaveBeenCalledTimes(1)
    audio().loaded()
    await run(overlay)
    await settle()
    audio().loaded()
    audio().fail()
    await settle()
    expect(recoverMedia).toHaveBeenCalledTimes(2)
    expect(audioLoads(loadBlob)).toEqual([])
    expect(audio().src).toBe(url('OPS/a.mp4'))
  })

  it('counts a stream failure during a move as a first one: the move opens the file after a forced refresh', async () => {
    const shared = [
      { name: 'c1', smil: wordSmil('c1', 'big.mp4', [10, 10]) },
      { name: 'c2', smil: wordSmil('c2', 'big.mp4', [10, 10], 10) },
    ]
    let open!: () => void
    const gate = new Promise<void>((resolve) => (open = resolve))
    const loadText = async (src: string) => {
      if (src === 'OPS/c2.smil') await gate
      return shared.find((chapter) => `OPS/${chapter.name}.smil` === src)?.smil ?? null
    }
    const { overlay, recoverMedia, loadBlob } = streamedBook({}, { chapters: shared, loadText })
    await overlay.start(0)
    audio().loaded()
    audio().playTo(5)
    const moving = overlay.start(1)
    await flush()
    audio().fail()
    open()
    await moving
    await settle()
    expect(recoverMedia).toHaveBeenCalledTimes(1)
    expect(audioLoads(loadBlob)).toEqual([])
    expect(audio().src).toBe(url('OPS/big.mp4'))
  })

  it('warms the next streamed file once, however many moves there are in the current one', async () => {
    const { overlay, warmMedia } = streamedBook()
    await overlay.start(0)
    await settle()
    overlay.next()
    await settle()
    overlay.next()
    await settle()
    expect(warmMedia.mock.calls.map(([src]) => src)).toEqual(['OPS/b.mp4'])
  })

  it('checks the sign-in when Play resumes a streamed file', async () => {
    const { overlay, prepareMedia } = streamedBook()
    await overlay.start(0)
    audio().loaded()
    overlay.pause()
    overlay.resume()
    await settle()
    expect(prepareMedia).toHaveBeenCalledTimes(2)
  })

  it('keeps downloading for a book with no media URL', async () => {
    const { overlay, loadBlob } = makeBook(chapters)
    await overlay.start(0)
    expect(audio().src).toBe('blob:1')
    expect(audioLoads(loadBlob).map(([src]) => src)).toContain('OPS/a.mp4')
  })
})
