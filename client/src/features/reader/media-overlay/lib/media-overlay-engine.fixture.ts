import { afterEach, beforeEach, vi } from 'vitest'

// @ts-expect-error public Foliate asset has no TypeScript declarations.
import { EPUB } from '../../../../../public/assets/foliate/epub.js'

type Detail = { text: string; sentence: string | null; sectionIndex?: number; gap?: boolean; code?: string }

export class FakeAudio extends EventTarget {
  static instances: FakeAudio[] = []
  static refusePlay: string | null = null

  paused = true
  ended = false
  readyState = 0
  duration = NaN
  volume = 1
  playbackRate = 1
  defaultPlaybackRate = 1
  preload = ''
  sources: string[] = []
  error: { code: number } | null = null
  seeks: number[] = []
  plays = 0
  #src = ''
  #time = 0

  constructor() {
    super()
    FakeAudio.instances.push(this)
  }

  get src() {
    return this.#src
  }

  set src(value: string) {
    this.error = null
    this.#src = value
    this.sources.push(value)
    this.readyState = 0
    this.#time = 0
  }

  get currentTime() {
    return this.#time
  }

  set currentTime(value: number) {
    this.#time = value
    this.seeks.push(value)
  }

  removeAttribute() {
    this.#src = ''
  }

  load() {}

  play(): Promise<void> {
    this.plays++
    if (FakeAudio.refusePlay) {
      const error = new Error('refused')
      error.name = FakeAudio.refusePlay
      return Promise.reject(error)
    }
    this.paused = false
    this.dispatchEvent(new Event('playing'))
    return Promise.resolve()
  }

  pause() {
    if (this.paused) return
    this.paused = true
    this.dispatchEvent(new Event('pause'))
  }

  loaded(duration = 600) {
    this.readyState = 1
    this.duration = duration
    this.dispatchEvent(new Event('loadedmetadata'))
  }

  /** The source failed: `code` 2 is a network error, 3 a decode error. */
  fail(code = 2) {
    this.error = { code }
    this.paused = true
    this.dispatchEvent(new Event('error'))
  }

  playTo(time: number) {
    this.#time = time
    this.dispatchEvent(new Event('timeupdate'))
  }
}

// One chapter: a sentence `<seq>` with an `epub:textref` per sentence, and one `<par>` per word, as
// Storyteller writes it. `words` lists the sentences of the chapter as word counts.
export function wordSmil(chapter: string, audio: string, words: number[], start = 0): string {
  let time = start
  const sentences = words.map((count, s) => {
    const pars = Array.from({ length: count }, (_, w) => {
      const par = `<par id="${chapter}-s${s}-w${w}"><text src="${chapter}.xhtml#${chapter}-s${s}-w${w}"/><audio src="${audio}" clipBegin="${time.toFixed(2)}s" clipEnd="${(time + 0.4).toFixed(2)}s"/></par>`
      time += 0.5
      return par
    }).join('')
    return `<seq id="${chapter}-s${s}" epub:textref="${chapter}.xhtml#${chapter}-s${s}">${pars}</seq>`
  })
  return `<?xml version="1.0"?><smil xmlns="http://www.w3.org/ns/SMIL" xmlns:epub="http://www.idpf.org/2007/ops"><body><seq id="${chapter}_overlay" epub:textref="${chapter}.xhtml" epub:type="chapter">${sentences.join('')}</seq></body></smil>`
}

/** How a streamed book reaches its narration: the URL of a file, and the sign-in refresh before one. */
export interface StreamedMedia {
  getMediaUrl?: (src: string) => string | null
  prepareMedia?: () => Promise<unknown>
  recoverMedia?: () => Promise<unknown>
  warmMedia?: (src: string, signal: AbortSignal) => Promise<unknown>
  getSize?: (src: string) => number
}

export function makeBook(
  chapters: { name: string; smil: string | null }[],
  loadText?: (src: string) => Promise<string | null>,
  media: StreamedMedia = {},
) {
  const smil = new Map(chapters.map((chapter) => [`OPS/${chapter.name}.smil`, chapter.smil]))
  const loadBlob = vi.fn<(src: string) => Promise<Blob>>(async (src) => new Blob([src]))
  const book = new EPUB({ loadText: loadText ?? (async (src: string) => smil.get(src) ?? null), loadBlob, getSize: () => 0, ...media })
  book.sections = chapters.map((chapter) => ({
    id: `OPS/${chapter.name}.xhtml`,
    mediaOverlay: chapter.smil === null ? null : { id: `${chapter.name}_overlay`, href: `OPS/${chapter.name}.smil` },
  }))
  book.media = {}
  const overlay = book.getMediaOverlay()
  const events = { highlight: [] as Detail[], unhighlight: [] as Detail[], state: [] as string[], error: [] as Detail[], progress: [] as unknown[] }
  overlay.addEventListener('highlight', (e: Event) => events.highlight.push((e as CustomEvent<Detail>).detail))
  overlay.addEventListener('unhighlight', (e: Event) => events.unhighlight.push((e as CustomEvent<Detail>).detail))
  overlay.addEventListener('statechange', (e: Event) => events.state.push((e as CustomEvent<{ state: string }>).detail.state))
  overlay.addEventListener('error', (e: Event) => events.error.push((e as CustomEvent<Detail>).detail))
  overlay.addEventListener('progress', (e: Event) => events.progress.push((e as CustomEvent).detail))
  return { book, overlay, loadBlob, events }
}

export const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
export const audio = () => {
  const element = FakeAudio.instances.at(-1)
  if (!element) throw new Error('no audio element')
  return element
}
export const fragment = (detail: Detail | undefined) => detail?.text.split('#')[1]

/** Replaces the browser's audio and object URLs with fakes for each test of the block it is called in. */
export function installFakeMedia() {
  const originalAudio = globalThis.Audio
  const originalCreateObjectURL = URL.createObjectURL
  const originalRevokeObjectURL = URL.revokeObjectURL
  let urls = 0

  beforeEach(() => {
    FakeAudio.instances = []
    FakeAudio.refusePlay = null
    urls = 0
    globalThis.Audio = FakeAudio as unknown as typeof Audio
    URL.createObjectURL = vi.fn<(object: Blob | MediaSource) => string>(() => `blob:${++urls}`)
    URL.revokeObjectURL = vi.fn<(url: string) => void>()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    globalThis.Audio = originalAudio
    URL.createObjectURL = originalCreateObjectURL
    URL.revokeObjectURL = originalRevokeObjectURL
    vi.restoreAllMocks()
  })
}
