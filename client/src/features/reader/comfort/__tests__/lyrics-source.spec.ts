import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import type { FoliateNarratedChapter } from '../../epub/composables/useFoliate'
import { useLyricsChapter } from '../composables/useLyricsChapter'

// @ts-expect-error public Foliate asset has no TypeScript declarations.
import { EPUB } from '../../../../../public/assets/foliate/epub.js'

function smil(chapter: string, sentences: number[]): string {
  const seqs = sentences.map((count, s) => {
    const pars = Array.from(
      { length: count },
      (_, w) =>
        `<par><text src="${chapter}.xhtml#${chapter}-s${s}-w${w}"/><audio src="${chapter}.mp4" clipBegin="${s + w * 0.2}s" clipEnd="${s + w * 0.2 + 0.1}s"/></par>`,
    ).join('')
    return `<seq epub:textref="${chapter}.xhtml#${chapter}-s${s}">${pars}</seq>`
  })
  return `<?xml version="1.0"?><smil xmlns="http://www.w3.org/ns/SMIL" xmlns:epub="http://www.idpf.org/2007/ops"><body><seq epub:textref="${chapter}.xhtml">${seqs.join('')}</seq></body></smil>`
}

class QuietAudio extends EventTarget {
  static count = 0
  paused = true
  readyState = 0
  currentTime = 0
  play() {
    return Promise.resolve()
  }
  pause() {}
  load() {}
  removeAttribute() {}
  setAttribute() {}
  constructor() {
    super()
    QuietAudio.count++
  }
}

describe('the narrated chapter the engine gives the lyrics view', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('lists the items of the chapter being played, with their sentences, and loads its document', async () => {
    const files = new Map([['OPS/c1.smil', smil('c1', [2, 1])]])
    const book = new EPUB({
      loadText: async (src: string) => files.get(src) ?? null,
      loadBlob: async (src: string) => new Blob([src]),
      getSize: () => 0,
    })
    const doc = new DOMParser().parseFromString('<html xmlns="http://www.w3.org/1999/xhtml"><body/></html>', 'application/xhtml+xml')
    const createDocument = vi.fn<() => Promise<Document>>(async () => doc)
    book.sections = [{ id: 'OPS/c1.xhtml', createDocument, mediaOverlay: { id: 'c1_overlay', href: 'OPS/c1.smil' } }]
    book.media = {}
    vi.stubGlobal('Audio', QuietAudio)
    const overlay = book.getMediaOverlay()
    expect(overlay.narratedChapter()).toBeNull()

    await overlay.start(0)
    const chapter = overlay.narratedChapter()
    expect(chapter.sectionIndex).toBe(0)
    expect(chapter.href).toBe('OPS/c1.xhtml')
    expect(chapter.items).toEqual([
      { text: 'OPS/c1.xhtml#c1-s0-w0', sentence: 'OPS/c1.xhtml#c1-s0' },
      { text: 'OPS/c1.xhtml#c1-s0-w1', sentence: 'OPS/c1.xhtml#c1-s0' },
      { text: 'OPS/c1.xhtml#c1-s1-w0', sentence: 'OPS/c1.xhtml#c1-s1' },
    ])
    expect(await chapter.loadDocument()).toBe(doc)
    overlay.stop()
  })

  it('moves a running narration to a tapped line on the same audio element, without stopping', async () => {
    const files = new Map([['OPS/c1.smil', smil('c1', [2, 1])]])
    const book = new EPUB({
      loadText: async (src: string) => files.get(src) ?? null,
      loadBlob: async (src: string) => new Blob([src]),
      getSize: () => 0,
    })
    book.sections = [{ id: 'OPS/c1.xhtml', mediaOverlay: { id: 'c1_overlay', href: 'OPS/c1.smil' } }]
    book.media = {}
    vi.stubGlobal('Audio', QuietAudio)
    QuietAudio.count = 0
    const overlay = book.getMediaOverlay()
    const highlights: string[] = []
    const states: string[] = []
    overlay.addEventListener('highlight', (e: Event) => highlights.push((e as CustomEvent<{ text: string }>).detail.text))
    overlay.addEventListener('statechange', (e: Event) => states.push((e as CustomEvent<{ state: string }>).detail.state))
    await overlay.start(0)
    await overlay.start(0, (item: { text: string }) => item.text.endsWith('#c1-s1-w0'))
    expect(QuietAudio.count).toBe(1)
    expect(highlights.at(-1)).toBe('OPS/c1.xhtml#c1-s1-w0')
    expect(states).not.toContain('ended')
    overlay.stop()
  })
})

function source(sectionIndex: number, loadDocument: () => Promise<Document>): FoliateNarratedChapter {
  return { sectionIndex, href: 'OPS/c.xhtml', items: [{ text: 'OPS/c.xhtml#a', sentence: null }], loadDocument }
}

function docWith(text: string): Document {
  return new DOMParser().parseFromString(
    `<html xmlns="http://www.w3.org/1999/xhtml"><body><p id="a">${text}</p></body></html>`,
    'application/xhtml+xml',
  )
}

describe('lyrics chapter loading', () => {
  it('waits for the overlay to reach the narrated chapter, retrying on the next word, then stops', async () => {
    const fragment = ref('OPS/c.xhtml#a')
    const ready = ref(false)
    const load = vi.fn<() => Promise<Document>>(async () => docWith('Ready.'))
    const { chapter } = useLyricsChapter({
      active: () => true,
      sectionIndex: () => 5,
      fragment: () => fragment.value,
      narratedChapter: () => source(ready.value ? 5 : 4, load),
    })
    await nextTick()
    expect(load).not.toHaveBeenCalled()
    ready.value = true
    fragment.value = 'OPS/c.xhtml#b'
    await vi.waitFor(() => expect(chapter.value?.lines[0]?.text).toBe('Ready.'))
    fragment.value = 'OPS/c.xhtml#c'
    await nextTick()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('loads a chapter once, however many words are narrated in it, and again only for a new chapter', async () => {
    const active = ref(true)
    const section = ref<number | null>(3)
    const load = vi.fn<() => Promise<Document>>(async () => docWith('Hello.'))
    const fragment = ref('OPS/c.xhtml#a')
    const { chapter } = useLyricsChapter({
      active: () => active.value,
      sectionIndex: () => section.value,
      fragment: () => fragment.value,
      narratedChapter: () => source(section.value ?? -1, load),
    })
    await vi.waitFor(() => expect(chapter.value?.lines.map((line) => line.text)).toEqual(['Hello.']))
    for (const word of ['b', 'c', 'unknown']) {
      fragment.value = `OPS/c.xhtml#${word}`
      await nextTick()
    }
    expect(load).toHaveBeenCalledTimes(1)

    section.value = 4
    await vi.waitFor(() => expect(chapter.value?.sectionIndex).toBe(4))
    expect(load).toHaveBeenCalledTimes(2)

    active.value = false
    await nextTick()
    expect(chapter.value).toBeNull()
  })

  it('shows an empty chapter instead of retrying when the document cannot be read', async () => {
    const load = vi.fn<() => Promise<Document>>(async () => {
      throw new Error('missing')
    })
    const fragment = ref('OPS/c.xhtml#a')
    const { chapter } = useLyricsChapter({
      active: () => true,
      sectionIndex: () => 2,
      fragment: () => fragment.value,
      narratedChapter: () => source(2, load),
    })
    await vi.waitFor(() => expect(chapter.value).toEqual({ sectionIndex: 2, lines: [], lineOf: new Map() }))
    fragment.value = 'OPS/c.xhtml#b'
    await nextTick()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('drops a slow chapter that narration already left', async () => {
    const section = ref(1)
    let release: (doc: Document) => void = () => undefined
    const slow = new Promise<Document>((resolve) => (release = resolve))
    const { chapter } = useLyricsChapter({
      active: () => true,
      sectionIndex: () => section.value,
      fragment: () => null,
      narratedChapter: () => source(section.value, section.value === 1 ? () => slow : async () => docWith('Second.')),
    })
    section.value = 2
    await vi.waitFor(() => expect(chapter.value?.sectionIndex).toBe(2))
    release(docWith('First.'))
    await slow
    await nextTick()
    expect(chapter.value?.lines[0]?.text).toBe('Second.')
  })
})
