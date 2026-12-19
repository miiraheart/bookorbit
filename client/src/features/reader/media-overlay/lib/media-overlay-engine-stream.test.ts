import { afterEach, describe, expect, it, vi } from 'vitest'
import { FakeAudio, audio, flush, installFakeMedia, makeBook, wordSmil } from './media-overlay-engine.fixture'

const chapters = [
  { name: 'c1', smil: wordSmil('c1', 'a.mp4', [10, 10]) },
  { name: 'c2', smil: wordSmil('c2', 'b.mp4', [10, 10]) },
]
const url = (src: string) => `/api/v1/epub/7/media-overlay/file/${src}?fileId=9`
const LARGE = 30 * 1024 * 1024

function streamedBook(sizes: Record<string, number> = {}) {
  const prepareMedia = vi.fn<() => Promise<void>>(async () => {})
  const recoverMedia = vi.fn<() => Promise<void>>(async () => {})
  const warmMedia = vi.fn<(src: string, signal: AbortSignal) => Promise<void>>(async () => {})
  const made = makeBook(chapters, undefined, {
    getMediaUrl: url,
    prepareMedia,
    recoverMedia,
    warmMedia,
    getSize: (src) => sizes[src] ?? LARGE,
  })
  return { ...made, prepareMedia, recoverMedia, warmMedia }
}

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

  it('ignores the play() rejection that comes with a failed stream', async () => {
    const { overlay, events } = streamedBook()
    await overlay.start(0)
    audio().loaded()
    audio().playTo(3)
    FakeAudio.refusePlay = 'NotSupportedError'
    overlay.pause()
    overlay.resume()
    audio().fail()
    FakeAudio.refusePlay = null
    await settle()
    expect(events.error).toEqual([])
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

  it('treats a stream that waits for data too long as failed', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { overlay, recoverMedia } = streamedBook()
    const started = overlay.start(0)
    await vi.advanceTimersByTimeAsync(0)
    await started
    audio().loaded()
    audio().playTo(2)
    audio().dispatchEvent(new Event('waiting'))
    await vi.advanceTimersByTimeAsync(7_000)
    expect(recoverMedia).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(recoverMedia).toHaveBeenCalledTimes(1)
  })

  it('checks the sign-in when Play resumes a streamed file', async () => {
    const { overlay, prepareMedia } = streamedBook()
    await overlay.start(0)
    audio().loaded()
    overlay.pause()
    overlay.resume()
    expect(prepareMedia).toHaveBeenCalledTimes(2)
  })

  it('keeps downloading for a book with no media URL', async () => {
    const { overlay, loadBlob } = makeBook(chapters)
    await overlay.start(0)
    expect(audio().src).toBe('blob:1')
    expect(audioLoads(loadBlob)).toContainEqual(['OPS/a.mp4'])
  })
})
