import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const howls: MockHowl[] = []
  class MockHowl {
    readonly options: Record<string, unknown>
    handlers: { event: string; handler: () => void }[] = []
    /** Howler 2.2.4 while `play()` waits for the browser: later calls are queued, and the queue never runs. */
    slowStart = false
    starting = false
    sounding = false
    lost: string[] = []
    stateValue = 'unloaded'
    position = 0
    loads = 0
    plays = 0
    startedAt: number | null = null
    unloaded = false
    speed = 1
    loudness = 1

    constructor(options: Record<string, unknown>) {
      this.options = options
      this.speed = options.rate as number
      this.loudness = options.volume as number
      howls.push(this)
    }

    state() {
      return this.stateValue
    }
    once(event: string, handler: () => void) {
      this.handlers.push({ event, handler })
      return this
    }
    load() {
      this.loads++
      this.stateValue = 'loading'
      return this
    }
    emitLoad() {
      this.stateValue = 'loaded'
      // Howler calls the handler added last first, and the one from the options last.
      const waiting = this.handlers.filter(({ event }) => event === 'load').reverse()
      this.handlers = this.handlers.filter(({ event }) => event !== 'load')
      for (const { handler } of waiting) handler()
      ;(this.options.onload as () => void)()
    }
    emitStarted() {
      this.starting = false
      this.sounding = true
      ;(this.options.onplay as () => void)()
    }
    emitRefused() {
      this.starting = false
      ;(this.options.onplayerror as (() => void) | undefined)?.()
    }
    playing() {
      return this.starting || this.sounding
    }
    emitError() {
      ;(this.options.onloaderror as (id: number, code: number) => void)(1, 4)
    }
    play() {
      this.plays++
      this.startedAt = this.position
      if (this.slowStart) this.starting = true
      else this.emitStarted()
      return 1
    }
    pause() {
      if (this.starting) {
        this.lost.push('pause')
        return this
      }
      this.sounding = false
      ;(this.options.onpause as () => void)()
      return this
    }
    seek(position?: number) {
      if (position !== undefined && this.starting) this.lost.push('seek')
      else if (position !== undefined) {
        this.position = position
        // Howler plays a sounding file again after a seek, under the same lock and without a play event.
        if (this.sounding && this.slowStart) {
          this.starting = true
          this.stateValue = 'loading'
        }
      }
      return this.position
    }
    duration() {
      return 600
    }
    rate(value?: number) {
      if (value === undefined) return this.speed
      if (this.starting) this.lost.push('rate')
      else this.speed = value
      return this
    }
    volume(value?: number) {
      if (value === undefined) return this.loudness
      if (this.starting) this.lost.push('volume')
      else this.loudness = value
      return this
    }
    stop() {
      if (this.starting) {
        this.lost.push('stop')
        return this
      }
      this.sounding = false
      ;(this.options.onstop as () => void)()
      return this
    }
    unload() {
      this.unloaded = true
      this.stateValue = 'unloaded'
      return this
    }
  }
  return { refresh: vi.fn<() => Promise<string>>(), howls, MockHowl }
})

vi.mock('@/lib/api', () => ({ refreshAccessToken: mocks.refresh }))
vi.mock('howler', () => ({ Howl: mocks.MockHowl }))

import { useAudioQueue } from './useAudioQueue'

const file = { assetId: 'aud_example', format: 'mp3', durationMs: 600_000 }
const contentUrl = '/api/v1/audiobooks/7/assets/aud_example/content'

function deferred() {
  let resolve!: (value: string) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<string>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

describe('useAudioQueue media error recovery', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    mocks.howls.length = 0
    mocks.refresh.mockReset()
  })

  it('renews the access cookie, resumes at the last known position, and preserves settings', async () => {
    mocks.refresh.mockResolvedValue('fresh-token')
    const queue = useAudioQueue(7, [file], vi.fn())
    queue.goToAsset(file.assetId, 120)
    const original = mocks.howls[0]!
    original.emitLoad()
    queue.setSpeed(1.5)
    queue.setVolume(0.4)
    queue.play()
    original.seek(143)
    expect(queue.position()).toBe(143)

    original.emitError()
    expect(queue.isPlaying.value).toBe(false)
    expect(queue.position()).toBe(143)
    await flushPromises()

    expect(mocks.refresh).toHaveBeenCalledOnce()
    expect(original.unloaded).toBe(true)
    const retry = mocks.howls[1]!
    expect(retry.options).toMatchObject({ src: [contentUrl], rate: 1.5, volume: 0.4 })
    expect(retry.loads).toBe(1)
    retry.emitLoad()
    expect(retry.position).toBe(143)
    expect(retry.plays).toBe(1)
    expect(queue.isPlaying.value).toBe(true)
    expect(queue.loadError.value).toBeNull()
  })

  it('surfaces a failed refresh without resetting the resume position', async () => {
    mocks.refresh.mockRejectedValue(new Error('refresh failed'))
    const queue = useAudioQueue(7, [file], vi.fn())
    queue.goToAsset(file.assetId, 120)
    mocks.howls[0]!.emitError()
    await flushPromises()

    expect(mocks.howls).toHaveLength(1)
    expect(queue.position()).toBe(120)
    expect(queue.isPlaying.value).toBe(false)
    expect(queue.loadError.value).toBe('Failed to load audio file')
  })

  it('does not refresh indefinitely when the retried media load also fails', async () => {
    mocks.refresh.mockResolvedValue('fresh-token')
    const queue = useAudioQueue(7, [file], vi.fn())
    queue.goToAsset(file.assetId, 120)
    mocks.howls[0]!.emitError()
    await flushPromises()
    mocks.howls[1]!.emitError()

    expect(mocks.refresh).toHaveBeenCalledOnce()
    expect(mocks.howls).toHaveLength(2)
    expect(queue.position()).toBe(120)
    expect(queue.loadError.value).toBe('Failed to load audio file')
  })

  it('can recover a later expiry after playback has successfully reloaded', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
    mocks.refresh.mockResolvedValue('fresh-token')
    const queue = useAudioQueue(7, [file], vi.fn())
    queue.goToAsset(file.assetId, 120)
    mocks.howls[0]!.emitError()
    await flushPromises()
    mocks.howls[1]!.emitLoad()

    now.mockReturnValue(1_006_000)
    mocks.howls[1]!.emitError()
    await flushPromises()

    expect(mocks.refresh).toHaveBeenCalledTimes(2)
    expect(mocks.howls).toHaveLength(3)
    expect(queue.loadError.value).toBeNull()
  })

  it('does not start a file that was waiting to load when the user pauses first', () => {
    const queue = useAudioQueue(7, [file], vi.fn())
    queue.goToAsset(file.assetId, 0)
    const howl = mocks.howls[0]!
    howl.stateValue = 'unloaded'

    queue.play()
    queue.pause()
    howl.emitLoad()

    expect(howl.plays).toBe(0)
    expect(queue.isPlaying.value).toBe(false)
  })

  it('keeps the play request while the next file loads, though the file before reports its stop, until paused', () => {
    const queue = useAudioQueue(7, [file, { ...file, assetId: 'aud_next' }], vi.fn())
    queue.goToAsset(file.assetId, 0)
    queue.play()
    queue.nextFile()
    queue.play()
    const before = mocks.howls.find((howl) => (howl.options.src as string[])[0] === contentUrl)!
    ;(before.options.onstop as () => void)()

    expect(queue.isPlaying.value).toBe(false)
    expect(queue.playRequested.value).toBe(true)
    queue.pause()
    expect(queue.playRequested.value).toBe(false)
  })

  it('keeps a pause pressed before the browser reports that playback started', () => {
    const queue = useAudioQueue(7, [file], vi.fn())
    queue.goToAsset(file.assetId, 0)
    const howl = mocks.howls[0]!
    howl.emitLoad()
    queue.play()
    queue.pause()
    ;(howl.options.onplay as () => void)()
    ;(howl.options.onpause as () => void)()

    expect(queue.playRequested.value).toBe(false)
    expect(queue.isPlaying.value).toBe(false)
  })

  describe('while the browser has not started the sound yet', () => {
    const next = { ...file, assetId: 'aud_next' }

    function starting(files = [file]) {
      const queue = useAudioQueue(7, files, vi.fn())
      queue.goToAsset(file.assetId, 0)
      const howl = mocks.howls[0]!
      howl.emitLoad()
      howl.slowStart = true
      queue.play()
      return { queue, howl }
    }

    it('silences a sound that was paused before it started', () => {
      const { queue, howl } = starting()
      queue.pause()
      howl.emitStarted()

      expect(howl.sounding).toBe(false)
      expect(queue.isPlaying.value).toBe(false)
      expect(howl.lost).toEqual([])
    })

    it('starts one sound for a play, pause and play again', () => {
      const { queue, howl } = starting()
      queue.pause()
      queue.play()
      queue.play()
      howl.emitStarted()
      queue.play()

      expect(howl.plays).toBe(1)
      expect(howl.sounding).toBe(true)
      expect(queue.isPlaying.value).toBe(true)
    })

    it('silences the file left behind by a track change, and keeps the new one playing', () => {
      const { queue, howl } = starting([file, next])
      queue.nextFile()
      queue.play()
      const after = mocks.howls.find((candidate) => candidate !== howl)!
      after.emitLoad()
      expect(queue.isPlaying.value).toBe(true)
      howl.emitStarted()

      expect(howl.sounding).toBe(false)
      expect(after.sounding).toBe(true)
      expect(queue.isPlaying.value).toBe(true)
      expect(howl.lost).toEqual([])
    })

    it('applies the place, speed and volume chosen meanwhile', () => {
      const { queue, howl } = starting()
      queue.seek(90)
      queue.setSpeed(1.5)
      queue.setVolume(0.4)
      expect(queue.position()).toBe(90)
      howl.emitStarted()
      howl.emitStarted()

      expect(howl).toMatchObject({ position: 90, sounding: true, speed: 1.5, loudness: 0.4, lost: [] })
      expect(queue.position()).toBe(90)
    })

    it('drops the play request when the browser refuses, and starts from the same place on the next press', () => {
      const { queue, howl } = starting()
      queue.seek(90)
      howl.emitRefused()
      expect(queue.playRequested.value).toBe(false)
      expect(queue.isPlaying.value).toBe(false)

      // Howler takes a refused sound back to its start.
      howl.position = 0
      queue.play()
      expect(howl.plays).toBe(2)
      expect(howl.startedAt).toBe(90)
      howl.emitStarted()
      expect(queue.isPlaying.value).toBe(true)
    })

    it('keeps a skip and a pause made while an earlier jump still buffers', () => {
      const { queue, howl } = starting()
      howl.emitStarted()
      queue.seek(300)
      queue.seek(285)
      expect(queue.position()).toBe(285)
      queue.pause()
      howl.emitStarted()

      expect(howl).toMatchObject({ position: 285, sounding: false, lost: [] })
      expect(queue.position()).toBe(285)
      expect(queue.isPlaying.value).toBe(false)
    })

    it('silences the file left behind even while the new one renews its access', () => {
      mocks.refresh.mockReturnValue(deferred().promise)
      const { queue, howl } = starting([file, next])
      queue.nextFile()
      queue.play()
      mocks.howls.find((candidate) => candidate !== howl)!.emitError()
      howl.emitStarted()

      expect(howl.sounding).toBe(false)
    })
  })

  it('seeks before it starts when play was pressed while the file loads', () => {
    const queue = useAudioQueue(7, [file], vi.fn())
    queue.goToAsset(file.assetId, 120)
    const howl = mocks.howls[0]!
    howl.slowStart = true
    queue.play()
    expect(howl.plays).toBe(0)
    howl.emitLoad()

    expect(howl.plays).toBe(1)
    expect(howl).toMatchObject({ position: 120, lost: [] })
  })

  it('starts at its place when play is pressed between the end of the load and its event', () => {
    const queue = useAudioQueue(7, [file], vi.fn())
    queue.goToAsset(file.assetId, 120)
    const howl = mocks.howls[0]!
    howl.slowStart = true
    howl.stateValue = 'loaded'
    queue.play()
    expect(howl).toMatchObject({ plays: 1, startedAt: 120 })
    howl.emitLoad()
    howl.emitStarted()

    expect(howl).toMatchObject({ plays: 1, position: 120, lost: [] })
  })

  it('keeps a seek made between the end of the load and its event', () => {
    const queue = useAudioQueue(7, [file], vi.fn())
    queue.goToAsset(file.assetId, 120)
    const howl = mocks.howls[0]!
    howl.stateValue = 'loaded'
    queue.seek(300)
    howl.emitLoad()

    expect(howl.position).toBe(300)
    expect(queue.position()).toBe(300)
  })

  it('loads a file once when the listener leaves it and comes back while it loads', () => {
    const queue = useAudioQueue(7, [file, { ...file, assetId: 'aud_next' }], vi.fn())
    queue.goToAsset(file.assetId, 0)
    queue.nextFile()
    queue.prevFile()

    expect(mocks.howls[0]!.loads).toBe(1)
  })

  it('builds a failed file again when the listener comes back to it', async () => {
    mocks.refresh.mockRejectedValue(new Error('refresh failed'))
    const queue = useAudioQueue(7, [file, { ...file, assetId: 'aud_next' }], vi.fn())
    queue.goToAsset(file.assetId, 0)
    const broken = mocks.howls[0]!
    broken.emitError()
    await flushPromises()
    queue.nextFile()
    queue.prevFile()
    queue.play()

    expect(broken.unloaded).toBe(true)
    const again = mocks.howls.at(-1)!
    expect(again.options).toMatchObject({ src: [contentUrl] })
    again.emitLoad()
    expect(again.plays).toBe(1)
  })

  it('loads a failed file again on the next press', async () => {
    mocks.refresh.mockRejectedValue(new Error('refresh failed'))
    const queue = useAudioQueue(7, [file], vi.fn())
    queue.goToAsset(file.assetId, 120)
    mocks.howls[0]!.emitError()
    await flushPromises()
    expect(queue.loadError.value).not.toBeNull()

    queue.play()
    expect(mocks.howls[0]!.unloaded).toBe(true)
    expect(queue.loadError.value).toBeNull()
    mocks.howls[1]!.emitLoad()
    expect(mocks.howls[1]!).toMatchObject({ position: 120, plays: 1 })
    expect(queue.isPlaying.value).toBe(true)
  })

  it('does not resume playback if the user pauses while credentials refresh', async () => {
    const pending = deferred()
    mocks.refresh.mockReturnValue(pending.promise)
    const queue = useAudioQueue(7, [file], vi.fn())
    queue.goToAsset(file.assetId, 120)
    const original = mocks.howls[0]!
    original.emitLoad()
    queue.play()
    original.emitError()
    queue.pause()
    pending.resolve('fresh-token')
    await flushPromises()
    const retry = mocks.howls[1]!
    retry.emitLoad()

    expect(retry.position).toBe(120)
    expect(retry.plays).toBe(0)
    expect(queue.isPlaying.value).toBe(false)
  })

  it('keeps a jump in the same file made between the end of its load and the load event', () => {
    const queue = useAudioQueue(7, [file], vi.fn())
    queue.goToAsset(file.assetId, 120)
    const howl = mocks.howls[0]!
    howl.stateValue = 'loaded'
    queue.goToAsset(file.assetId, 500)
    howl.emitLoad()

    expect(howl.position).toBe(500)
    expect(queue.currentPosition.value).toBe(500)
  })

  it('ignores a refresh that completes after the queue is destroyed', async () => {
    const pending = deferred()
    mocks.refresh.mockReturnValue(pending.promise)
    const queue = useAudioQueue(7, [file], vi.fn())
    queue.goToAsset(file.assetId, 120)
    mocks.howls[0]!.emitError()
    queue.destroy()
    pending.resolve('fresh-token')
    await flushPromises()

    expect(mocks.howls).toHaveLength(1)
    expect(queue.loadError.value).toBeNull()
  })

  it('does not replace a different asset after navigation during refresh', async () => {
    const pending = deferred()
    mocks.refresh.mockReturnValue(pending.promise)
    const nextFile = { assetId: 'aud_next', format: 'mp3', durationMs: 600_000 }
    const queue = useAudioQueue(7, [file, nextFile], vi.fn())
    queue.goToAsset(file.assetId, 120)
    mocks.howls[0]!.emitError()
    queue.nextFile()
    pending.resolve('fresh-token')
    await flushPromises()

    expect(queue.currentIndex.value).toBe(1)
    expect(mocks.howls).toHaveLength(2)
    expect(queue.loadError.value).toBeNull()
  })
})
