import { ref } from 'vue'
import type { EpubComfortSettings } from '@bookorbit/types'
import { applyBionic, removeBionic } from '../lib/bionic'
import { applyComfortStyle, firstBlockIn, focusBlockOf, setLineFocus } from '../lib/comfort-css'

export interface RulerBand {
  top: number
  height: number
}

export interface ReadingAidsOptions {
  comfort: () => EpubComfortSettings
  css: () => string
  /** Chapter documents currently laid out. */
  docs: () => Document[]
  /** The element the band and focus are measured against (the book area). */
  host: () => HTMLElement | null
  /** Bold word starts reflow text, so fixed-layout pages never get them. */
  allowsBionic: () => boolean
  /** True while read-along leads: the narrated sentence, not the pointer, decides the line. */
  narrating: () => boolean
  /** Called after bold word starts were added or removed in a laid-out chapter. */
  onTextChanged?: () => void
}

const MIN_BAND_LINES = 1.4

function lineHeightOf(el: Element | null): number {
  const view = el?.ownerDocument.defaultView
  if (!el || !view) return 24
  const style = view.getComputedStyle(el)
  const lineHeight = Number.parseFloat(style.lineHeight)
  return Number.isFinite(lineHeight) ? lineHeight : Number.parseFloat(style.fontSize) * 1.5 || 24
}

/** Top of a chapter document's viewport within the host, in host coordinates. */
function frameOffset(doc: Document, host: HTMLElement): number | null {
  const frame = doc.defaultView?.frameElement
  if (!frame) return null
  return frame.getBoundingClientRect().top - host.getBoundingClientRect().top
}

export function useReadingAids(options: ReadingAidsOptions) {
  const band = ref<RulerBand | null>(null)
  let sentence: Element | null = null
  let pointer: { doc: Document; y: number; target: Element | null } | null = null
  const attached = new WeakSet<Document>()

  function measure() {
    const host = options.host()
    if (!host || !options.comfort().readingRuler) {
      band.value = null
      return
    }
    if (options.narrating() && sentence?.isConnected) {
      const offset = frameOffset(sentence.ownerDocument, host)
      if (offset === null) return
      const rect = sentence.getBoundingClientRect()
      const minHeight = lineHeightOf(sentence) * MIN_BAND_LINES
      const height = Math.max(rect.height, minHeight)
      band.value = { top: offset + rect.top - (height - rect.height) / 2, height }
      return
    }
    if (pointer?.doc.defaultView) {
      const offset = frameOffset(pointer.doc, host)
      if (offset === null) return
      const height = lineHeightOf(pointer.target) * MIN_BAND_LINES
      band.value = { top: offset + pointer.y - height / 2, height }
      return
    }
    band.value = null
  }

  function focus(doc: Document, block: Element | null) {
    if (options.comfort().lineFocus) setLineFocus(doc, block)
    else setLineFocus(doc, null)
  }

  function handlePointer(event: PointerEvent) {
    if (options.narrating()) return
    const target = event.target instanceof Element ? event.target : null
    const doc = target?.ownerDocument ?? (event.currentTarget as Document)
    pointer = { doc, y: event.clientY, target }
    const block = focusBlockOf(target)
    if (block) focus(doc, block)
    measure()
  }

  function decorate(doc: Document): boolean {
    const comfort = options.comfort()
    applyComfortStyle(doc, options.css())
    const changed = comfort.bionicReading && options.allowsBionic() ? applyBionic(doc) > 0 : removeBionic(doc)
    if (!comfort.lineFocus) setLineFocus(doc, null)
    return changed
  }

  /** Called for each chapter as it loads. */
  function attach(doc: Document) {
    decorate(doc)
    if (attached.has(doc)) return
    attached.add(doc)
    doc.addEventListener('pointermove', handlePointer, { passive: true })
    doc.addEventListener('pointerdown', handlePointer, { passive: true })
  }

  /** Re-applies every aid after a setting changed. */
  function refresh() {
    let changed = false
    for (const doc of options.docs()) changed = decorate(doc) || changed
    if (changed) options.onTextChanged?.()
    if (sentence?.isConnected) focus(sentence.ownerDocument, focusBlockOf(sentence))
    measure()
  }

  function onSentence(el: Element | null) {
    sentence = el
    if (el) focus(el.ownerDocument, focusBlockOf(el))
    measure()
  }

  /** After a page turn or scroll without narration, the first visible paragraph takes the focus. */
  function onRelocate(range: Range | null | undefined) {
    if (!options.narrating() && range && options.comfort().lineFocus) {
      const block = firstBlockIn(range)
      if (block) focus(block.ownerDocument, block)
    }
    measure()
  }

  return { band, attach, refresh, onSentence, onRelocate, measure }
}
