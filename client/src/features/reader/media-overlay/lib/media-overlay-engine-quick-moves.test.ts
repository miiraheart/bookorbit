import { describe, expect, it, vi } from 'vitest'
import { FakeAudio, audio, flush, installFakeMedia, makeBook, wordSmil } from './media-overlay-engine.fixture'

const names = ['a', 'b', 'c', 'd']
// Four chapters of 19.9 s, each in its own audio file.
const chapters = names.map((name, i) => ({ name: `c${i + 1}`, smil: wordSmil(`c${i + 1}`, `${name}.mp4`, [20, 20]) }))
const url = (src: string) => `/media/${src}`
const settle = async () => {
  for (let i = 0; i < 12; i++) await flush()
}

function book(size: number | ((src: string) => number), shape = chapters) {
  const checks: (() => void)[] = []
  let hold = false
  const prepareMedia = vi.fn<() => Promise<void>>(() => (hold ? new Promise((resolve) => checks.push(resolve)) : Promise.resolve()))
  const made = makeBook(shape, undefined, {
    getMediaUrl: url,
    prepareMedia,
    warmMedia: async () => {},
    getSize: typeof size === 'number' ? () => size : size,
  })
  return {
    ...made,
    holdChecks: () => (hold = true),
    releaseChecks: () => checks.splice(0).forEach((release) => release()),
  }
}

/** Downloads that end only when told to, and that an abort rejects as a real request does. */
function holdDownloads(loadBlob: ReturnType<typeof book>['loadBlob']) {
  const requests: { src: string; aborted: boolean; finish: () => void }[] = []
  loadBlob.mockClear()
  loadBlob.mockImplementation(
    ((src: string, _type?: string, signal?: AbortSignal) =>
      new Promise<Blob>((resolve, reject) => {
        const request = { src, aborted: false, finish: () => resolve(new Blob([src])) }
        requests.push(request)
        signal?.addEventListener('abort', () => {
          request.aborted = true
          reject(new DOMException('aborted', 'AbortError'))
        })
      })) as typeof loadBlob,
  )
  return requests
}

const STREAMED = 30 * 1024 * 1024
const DOWNLOADED = 1024

describe('foliate MediaOverlay engine: quick moves over the edge of a file', () => {
  installFakeMedia()

  async function playingLast(...shape: Parameters<typeof book>) {
    const made = book(...shape)
    await made.overlay.start(3)
    await settle()
    audio().loaded()
    audio().playTo(5)
    audio().sources.length = 0
    return made
  }

  it('adds up five presses of 10 s back and opens only the last place', async () => {
    const { overlay, loadBlob, holdChecks, releaseChecks } = await playingLast(STREAMED)
    holdChecks()
    for (let i = 0; i < 5; i++) void overlay.seekBy(-10)
    await settle()
    releaseChecks()
    await settle()
    audio().loaded()

    expect(audio().sources).toEqual([url('OPS/a.mp4')])
    expect(audio().currentTime).toBeCloseTo(14.7)
    expect(audio().paused).toBe(false)
    expect(FakeAudio.instances).toHaveLength(1)
    expect(loadBlob.mock.calls.filter(([src]) => src.endsWith('.mp4'))).toEqual([])
  })

  it('goes from a file still opening back to the one that is open', async () => {
    const { overlay, holdChecks, releaseChecks } = await playingLast(STREAMED)
    holdChecks()
    void overlay.seekBy(-10)
    void overlay.seekBy(10)
    void overlay.seekBy(2)
    await settle()
    releaseChecks()
    await settle()

    expect(audio().sources).toEqual([])
    expect(audio().currentTime).toBeCloseTo(7)
    expect(audio().paused).toBe(false)
  })

  it('skips on from a previous chapter whose file is still opening', async () => {
    const { overlay, holdChecks, releaseChecks } = await playingLast(STREAMED)
    holdChecks()
    void overlay.start(2)
    void overlay.seekBy(-10)
    await settle()
    releaseChecks()
    await settle()
    audio().loaded()

    expect(audio().sources).toEqual([url('OPS/b.mp4')])
    expect(audio().currentTime).toBeCloseTo(9.9)
  })

  it('leaves one download running, that of the last place, and does not ask twice for its file', async () => {
    const { overlay, loadBlob } = await playingLast(DOWNLOADED)
    const requests = holdDownloads(loadBlob)
    for (let i = 0; i < 5; i++) {
      void overlay.seekBy(-10)
      await settle()
    }
    const running = requests.filter(({ aborted }) => !aborted)
    expect(running.map(({ src }) => src)).toEqual(['OPS/a.mp4'])
    expect(requests.map(({ src }) => src)).toEqual(['OPS/c.mp4', 'OPS/b.mp4', 'OPS/a.mp4'])

    running[0]!.finish()
    await settle()
    audio().loaded()
    expect(audio().sources).toHaveLength(1)
    expect(audio().currentTime).toBeCloseTo(14.7)
  })

  it('cancels the download of a file when narration stops', async () => {
    const { overlay, loadBlob } = await playingLast(DOWNLOADED)
    const requests = holdDownloads(loadBlob)
    void overlay.seekBy(-10)
    await settle()
    overlay.stop()
    expect(requests.map(({ aborted }) => aborted)).toEqual([true])
  })

  it('still opens the place of the press before when the next one cannot be placed', async () => {
    const unknown = chapters.map((chapter, i) => (i === 1 ? { ...chapter, smil: chapter.smil.replace(/ clipEnd="[^"]*"/g, '') } : chapter))
    const { overlay, holdChecks, releaseChecks } = await playingLast(STREAMED, unknown)
    holdChecks()
    void overlay.seekBy(-10)
    void overlay.seekBy(-30)
    await settle()
    releaseChecks()
    await settle()
    audio().loaded()

    expect(audio().sources).toEqual([url('OPS/c.mp4')])
    expect(audio().currentTime).toBeCloseTo(14.9)
    expect(audio().paused).toBe(false)
  })

  it('keeps the download of a move when the stream it leaves fails meanwhile', async () => {
    const { overlay, loadBlob, events } = await playingLast((src) => (src.endsWith('c.mp4') ? DOWNLOADED : STREAMED))
    const requests = holdDownloads(loadBlob)
    void overlay.seekBy(-10)
    await settle()
    audio().fail()
    await settle()
    expect(requests.map(({ aborted }) => aborted)).toEqual([false])
    requests[0]!.finish()
    await settle()
    audio().loaded()

    expect(events.error).toEqual([])
    expect(audio().currentTime).toBeCloseTo(14.9)
  })

  it('keeps the next file on its way while the reader moves inside this one', async () => {
    const { overlay, loadBlob } = book(DOWNLOADED)
    await overlay.start(0)
    await settle()
    audio().loaded()
    audio().playTo(15)
    const next = () => loadBlob.mock.calls.filter(([src]) => src === 'OPS/b.mp4')
    expect(next()).toHaveLength(1)
    for (let i = 0; i < 3; i++) await overlay.seekBy(-3)
    await settle()
    expect(next()).toHaveLength(1)
  })
})
