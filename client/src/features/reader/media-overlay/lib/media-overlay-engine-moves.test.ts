import { describe, expect, it, vi } from 'vitest'
import { FakeAudio, audio, flush, fragment, installFakeMedia, makeBook, wordSmil } from './media-overlay-engine.fixture'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

const smilOf = (pars: string, outer = '') =>
  `<?xml version="1.0"?><smil xmlns="http://www.w3.org/ns/SMIL" xmlns:epub="http://www.idpf.org/2007/ops"><body>${outer ? outer.replace('PARS', pars) : pars}</body></smil>`
const par = (chapter: string, id: string, audioSrc: string, begin: number, end: number) =>
  `<par><text src="${chapter}.xhtml#${id}"/><audio src="${audioSrc}" clipBegin="${begin}s" clipEnd="${end}s"/></par>`

describe('foliate MediaOverlay engine: moves between places', () => {
  installFakeMedia()

  it('reports a chapter whose SMIL cannot be read, instead of ending the book, and retries it on Play', async () => {
    let offline = true
    const files = new Map([
      ['OPS/c1.smil', wordSmil('c1', 'a.mp4', [1])],
      ['OPS/c2.smil', wordSmil('c2', 'a.mp4', [2], 1)],
    ])
    const { overlay, events } = makeBook(
      [
        { name: 'c1', smil: '' },
        { name: 'c2', smil: '' },
      ],
      async (src) => (offline && src === 'OPS/c2.smil' ? null : (files.get(src) ?? null)),
    )
    await overlay.start(0)
    audio().loaded()

    audio().playTo(0.45)
    await flush()

    expect(events.state).not.toContain('ended')
    expect(events.state.at(-1)).toBe('paused')
    expect(events.error.map((e) => e.code)).toEqual(['load'])
    expect(audio().paused).toBe(true)

    offline = false
    expect(overlay.resume()).toBe(true)
    await flush()
    expect(fragment(events.highlight.at(-1))).toBe('c2-s0-w0')
    expect(events.state.at(-1)).toBe('playing')
  })

  it('does not take a chapter seq with a fragment as a sentence, and steps item by item', async () => {
    const pars = [par('c1', 'p1', 'a.mp4', 0, 1), par('c1', 'p2', 'a.mp4', 1, 2), par('c1', 'p3', 'a.mp4', 2, 3)].join('')
    const smil = smilOf(pars, '<seq epub:textref="c1.xhtml#chapter">PARS</seq>')
    const { overlay, events } = makeBook([{ name: 'c1', smil }])
    await overlay.start(0)
    audio().loaded()

    overlay.next()
    await flush()

    expect(events.highlight[0]?.sentence).toBeNull()
    expect(fragment(events.highlight.at(-1))).toBe('p2')
  })

  it('does not take a seq typed as a part of the book as a sentence', async () => {
    const pars = [par('c1', 'p1', 'a.mp4', 0, 1), par('c1', 'p2', 'a.mp4', 1, 2)].join('')
    const smil = smilOf(pars, '<seq epub:textref="c1.xhtml"><seq epub:type="section" epub:textref="c1.xhtml#sec1">PARS</seq></seq>')
    const { overlay, events } = makeBook([{ name: 'c1', smil }])

    await overlay.start(0)

    expect(events.highlight[0]?.sentence).toBeNull()
  })

  it('reports an audio file the loader could not fetch as a load failure', async () => {
    const { overlay, loadBlob, events } = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [2]) }])
    loadBlob.mockResolvedValueOnce(null as unknown as Blob)

    await overlay.start(0)
    await flush()

    expect(URL.createObjectURL).not.toHaveBeenCalled()
    expect(events.error.map((e) => e.code)).toEqual(['load'])
    expect(events.state.at(-1)).toBe('paused')
  })

  it('marks nothing after a stop that came while a step was still opening its file', async () => {
    const { overlay, events } = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [2, 2]) }])
    await overlay.start(0)
    audio().loaded()
    const before = events.highlight.length

    overlay.next()
    overlay.stop()
    await flush()

    expect(events.highlight).toHaveLength(before)
  })

  it('seeks to the next chapter when its first clip begins before where the file already is', async () => {
    const c2 = smilOf(`<seq epub:textref="c2.xhtml">${par('c2', 'q1', 'a.mp4', 0.9, 0.95)}${par('c2', 'q2', 'a.mp4', 1.0, 1.4)}</seq>`)
    const { overlay } = makeBook([
      { name: 'c1', smil: wordSmil('c1', 'a.mp4', [2]) },
      { name: 'c2', smil: c2 },
    ])
    await overlay.start(0)
    audio().loaded()

    audio().playTo(0.96)
    await flush()

    expect(audio().seeks.at(-1)).toBe(0.9)
  })

  it('keeps following its own audio when an older start is still waiting on a request', async () => {
    const hanging = deferred<string | null>()
    const files = new Map([
      ['OPS/c1.smil', wordSmil('c1', 'a.mp4', [2])],
      ['OPS/c2.smil', wordSmil('c2', 'b.mp4', [3])],
    ])
    const { overlay, events } = makeBook(
      [
        { name: 'c1', smil: '' },
        { name: 'c2', smil: '' },
      ],
      async (src) => (src === 'OPS/c1.smil' ? hanging.promise : (files.get(src) ?? null)),
    )
    void overlay.start(0)
    await flush()
    overlay.stop()
    await overlay.start(1)
    audio().loaded()

    audio().playTo(0.6)

    expect(fragment(events.highlight.at(-1))).toBe('c2-s0-w1')
    hanging.resolve(files.get('OPS/c1.smil')!)
    await flush()
    expect(fragment(events.highlight.at(-1))).toBe('c2-s0-w1')
  })

  it('starts the next narrated chapter at its beginning when the requested page has no narration', async () => {
    const c2 = smilOf(`<seq epub:textref="c2.xhtml">${par('c2', 'p1', 'a.mp4', 0, 1)}${par('c2', 'p2', 'a.mp4', 1, 2)}</seq>`)
    const { overlay, events } = makeBook([
      { name: 'c1', smil: null },
      { name: 'c2', smil: c2 },
    ])

    const found = await overlay.start(0, (item: { text: string }) => item.text.endsWith('#p2'))

    expect(found).toBe(true)
    expect(fragment(events.highlight[0])).toBe('p1')
  })

  it('lets a start that a newer one replaced fail without pausing the newer one', async () => {
    const pending = deferred<string | null>()
    const files = new Map([['OPS/c2.smil', wordSmil('c2', 'b.mp4', [2])]])
    const { overlay, events } = makeBook(
      [
        { name: 'c1', smil: '' },
        { name: 'c2', smil: '' },
      ],
      async (src) => (src === 'OPS/c1.smil' ? pending.promise : (files.get(src) ?? null)),
    )
    const older = overlay.start(0)
    await flush()
    await overlay.start(1)
    audio().loaded()

    pending.resolve('<not-smil')
    await older

    expect(events.error).toEqual([])
    expect(events.state.at(-1)).toBe('playing')
    expect(audio().paused).toBe(false)
  })

  it('sends no progress that mixes the next file with the time of the previous one', async () => {
    const twoFiles = smilOf(`<seq epub:textref="c1.xhtml">${par('c1', 'p1', 'a.mp4', 50, 60)}${par('c1', 'p2', 'b.mp4', 0, 10)}</seq>`)
    const { overlay, loadBlob, events } = makeBook([{ name: 'c1', smil: twoFiles }])
    const opening = deferred<Blob>()
    loadBlob.mockImplementation(async (src) => (src === 'OPS/b.mp4' ? opening.promise : new Blob([src])))
    await overlay.start(0)
    audio().loaded()
    audio().playTo(60.2)
    await flush()
    events.progress.length = 0

    audio().playTo(60.4)

    expect(events.progress).toEqual([])
    opening.resolve(new Blob(['b']))
  })

  it('brings narration back, paused, when Previous is pressed after the end of the book', async () => {
    const { overlay, events } = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [2, 2]) }])
    await overlay.start(0)
    audio().loaded()
    audio().playTo(5)
    await flush()
    expect(events.state.at(-1)).toBe('ended')

    overlay.prev()
    await flush()

    expect(events.state.at(-1)).toBe('paused')
    expect(fragment(events.highlight.at(-1))).toBe('c1-s0-w0')
    expect(overlay.resume()).toBe(true)
    expect(audio().paused).toBe(false)
  })

  it('keeps the place it plays when a move finds nothing in the section asked for', async () => {
    const { overlay, events } = makeBook([
      { name: 'c1', smil: wordSmil('c1', 'a.mp4', [3]) },
      { name: 'c2', smil: wordSmil('c2', 'b.mp4', [2]) },
    ])
    await overlay.start(0)
    audio().loaded()

    const found = await overlay.start(1, () => false)
    audio().playTo(1.1)

    expect(found).toBe(false)
    expect(fragment(events.highlight.at(-1))).toBe('c1-s0-w2')
    expect(events.highlight.at(-1)?.sectionIndex).toBe(0)
  })

  it('carries a pause asked for during a lookup through the fallback start', async () => {
    const pending = deferred<string | null>()
    const smil = wordSmil('c2', 'b.mp4', [2])
    const { overlay } = makeBook(
      [
        { name: 'c1', smil: wordSmil('c1', 'a.mp4', [2]) },
        { name: 'c2', smil: '' },
      ],
      async (src) => (src === 'OPS/c1.smil' ? wordSmil('c1', 'a.mp4', [2]) : pending.promise),
    )
    await overlay.start(0)
    audio().loaded()
    const plays = audio().plays

    const lookup = overlay.start(1, () => false)
    await flush()
    overlay.pause()
    pending.resolve(smil)
    expect(await lookup).toBe(false)
    await overlay.start(1)

    expect(audio().plays).toBe(plays)
    expect(audio().paused).toBe(true)
  })

  it('plays a tapped place after a pause made while the next chapter was loading', async () => {
    const opening = deferred<Blob>()
    const { overlay, loadBlob } = makeBook([
      { name: 'c1', smil: wordSmil('c1', 'a.mp4', [1]) },
      { name: 'c2', smil: wordSmil('c2', 'b.mp4', [2]) },
    ])
    loadBlob.mockImplementation(async (src) => (src === 'OPS/b.mp4' ? opening.promise : new Blob([src])))
    await overlay.start(0)
    audio().loaded()
    audio().playTo(0.45)
    await flush()
    overlay.pause()
    opening.resolve(new Blob(['b']))
    await flush()
    expect(audio().paused).toBe(true)

    await overlay.start(1)

    expect(audio().paused).toBe(false)
  })

  it('stays at the end of the book when paused there, as the lock screen may do', async () => {
    const { overlay, events } = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', [2]) }])
    await overlay.start(0)
    audio().loaded()
    audio().playTo(5)
    await flush()

    overlay.pause()

    expect(events.state.at(-1)).toBe('ended')
    expect(overlay.resume()).toBe(false)
  })

  it('ignores the abort of a play that a newer file replaced', async () => {
    const { overlay, events } = makeBook([
      { name: 'c1', smil: wordSmil('c1', 'a.mp4', [1]) },
      { name: 'c2', smil: wordSmil('c2', 'b.mp4', [2]) },
    ])
    const firstPlay = deferred<void>()
    const play = vi.spyOn(FakeAudio.prototype, 'play').mockImplementationOnce(function (this: FakeAudio) {
      this.plays++
      return firstPlay.promise
    })
    await overlay.start(0)
    audio().loaded()

    audio().paused = false
    audio().playTo(0.45)
    await flush()
    firstPlay.reject(Object.assign(new Error('replaced'), { name: 'AbortError' }))
    await flush()

    expect(play).toHaveBeenCalledTimes(2)
    expect(events.error).toEqual([])
    expect(audio().paused).toBe(false)
    expect(fragment(events.highlight.at(-1))).toBe('c2-s0-w0')
  })

  it('reports paused, not playing, when a start finds no narration from the page on', async () => {
    const { overlay, events } = makeBook([
      { name: 'c1', smil: wordSmil('c1', 'a.mp4', [2]) },
      { name: 'c2', smil: null },
    ])
    expect(await overlay.start(1)).toBe(false)
    expect(events.state).toEqual(['paused'])
  })

  it('reports paused when the chapter asked for has no narrated item', async () => {
    const { overlay, events } = makeBook([{ name: 'c1', smil: wordSmil('c1', 'a.mp4', []) }])
    expect(await overlay.start(0)).toBe(false)
    expect(events.state).toEqual(['paused'])
  })

  it('keeps playing its own place when a start that finds nothing replaced a move to the next file', async () => {
    const { overlay, events, loadBlob } = makeBook([
      { name: 'c1', smil: wordSmil('c1', 'a.mp4', [2]) },
      { name: 'c2', smil: wordSmil('c2', 'b.mp4', [2]) },
      { name: 'c3', smil: null },
    ])
    const next = deferred<Blob>()
    loadBlob.mockImplementation(async (src: string) => (src.endsWith('b.mp4') ? next.promise : new Blob([src])))
    await overlay.start(0)
    audio().loaded()
    audio().playTo(5)
    await flush()

    expect(await overlay.start(2)).toBe(false)
    next.resolve(new Blob(['b']))
    await flush()
    audio().loaded()
    await flush()
    expect(audio().paused).toBe(false)
    expect(fragment(events.highlight.at(-1))).toBe('c2-s0-w0')
    expect(events.state.at(-1)).toBe('playing')
  })
})
