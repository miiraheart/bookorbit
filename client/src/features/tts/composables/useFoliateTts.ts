import { ref } from 'vue'
import * as ttsApi from '../api/tts.api'

interface FoliateContent {
  index: number
  doc?: Document
  overlayer?: {
    add(key: string, range: Range, draw: (rects: DOMRectList, opts: unknown) => Element, options: unknown): void
    remove(key: string): void
  }
}

interface FoliateRenderer extends EventTarget {
  getContents?: () => FoliateContent[]
  scrollToAnchor?: (anchor: Range, select?: boolean) => Promise<void>
}

interface FoliateViewElement extends HTMLElement {
  renderer?: FoliateRenderer
  resolveCFI?: (cfi: string) => { index?: number; anchor?: (doc: Document) => Range } | undefined
}

const TTS_HIGHLIGHT_KEY = '__tts_highlight__'
const TTS_HIGHLIGHT_COLOR = '#4FC3F7'

// Block-level tags, kept identical to Foliate's TTS block segmentation
// (public/assets/foliate/tts.js) and the server extractor
// (tts-text-extractor.service.ts htmlToBlocks). This is what guarantees that
// audio block index N (server) lines up with highlighted paragraph N (client).
const BLOCK_TAGS = new Set([
  'article',
  'aside',
  'audio',
  'blockquote',
  'caption',
  'details',
  'dialog',
  'div',
  'dl',
  'dt',
  'dd',
  'figure',
  'footer',
  'form',
  'figcaption',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hgroup',
  'hr',
  'li',
  'main',
  'math',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'tr',
])

const foliateReady = ref(false)
let rendererRef: FoliateRenderer | null = null
let foliateViewRef: FoliateViewElement | null = null
let chapterDoc: Document | null = null
let chapterBlockRanges: Range[] = []
let cachedVisibleRange: Range | null = null
let relocateCleanup: (() => void) | null = null

function createSvgElement(tag: string): SVGElement {
  return document.createElementNS('http://www.w3.org/2000/svg', tag)
}

function drawHighlight(rects: DOMRectList, options?: { color?: string }): Element {
  const g = createSvgElement('g')
  g.setAttribute('fill', options?.color ?? 'red')
  ;(g as SVGGElement).style.opacity = 'var(--overlayer-highlight-opacity, .3)'
  ;(g as SVGGElement).style.mixBlendMode = 'var(--overlayer-highlight-blend-mode, normal)'
  for (const { left, top, height, width } of rects) {
    const rect = createSvgElement('rect')
    rect.setAttribute('x', String(left))
    rect.setAttribute('y', String(top))
    rect.setAttribute('height', String(height))
    rect.setAttribute('width', String(width))
    g.append(rect)
  }
  return g
}

function rangeText(range: Range): string {
  return range.toString().trim()
}

// Mirror of Foliate's getBlocks() (public/assets/foliate/tts.js): one range per
// block-level element's content, in document order, skipping empty blocks.
function collectBlockRanges(doc: Document): Range[] {
  const body = doc.body
  if (!body) return []
  const ranges: Range[] = []
  let last: Range | null = null
  const walker = doc.createTreeWalker(body, NodeFilter.SHOW_ELEMENT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const name = (node as Element).tagName.toLowerCase()
    if (!BLOCK_TAGS.has(name)) continue
    if (last) {
      last.setEndBefore(node)
      if (rangeText(last)) ranges.push(last)
    }
    last = doc.createRange()
    last.setStart(node, 0)
  }
  if (!last) {
    last = doc.createRange()
    last.setStart(body.firstChild ?? body, 0)
  }
  last.setEndAfter(body.lastChild ?? body)
  if (rangeText(last)) ranges.push(last)
  return ranges
}

// A fixed layout spread shows two chapter documents; each keeps its own blocks.
const blockRangesByDoc = new WeakMap<Document, Range[]>()

function blockRangesOf(doc: Document): Range[] {
  if (doc === chapterDoc) return chapterBlockRanges
  let ranges = blockRangesByDoc.get(doc)
  if (!ranges) {
    ranges = collectBlockRanges(doc)
    blockRangesByDoc.set(doc, ranges)
  }
  return ranges
}

// A phone held upright shows one page of a spread: the other frame is laid out but not displayed.
function displayed(doc: Document): boolean {
  const frame = doc.defaultView?.frameElement as HTMLElement | null | undefined
  return frame?.parentElement?.style.display !== 'none'
}

function shownDocument(predicate: (content: FoliateContent) => boolean): Document | null {
  return rendererRef?.getContents?.()?.find((content) => content.doc && displayed(content.doc) && predicate(content))?.doc ?? null
}

function getContentForRange(range: Range): FoliateContent | null {
  const contents = rendererRef?.getContents?.()
  if (!contents?.length) return null
  const rangeDoc = range.commonAncestorContainer.ownerDocument
  return contents.find((content) => content.doc === rangeDoc) ?? contents[0] ?? null
}

function applyHighlight(range: Range) {
  try {
    const content = getContentForRange(range)
    const overlayer = content?.overlayer ?? rendererRef?.getContents?.()[0]?.overlayer
    if (!overlayer) return
    const ctor = overlayer.constructor as { highlight?: (rects: DOMRectList, options?: { color?: string }) => Element } | undefined
    const draw = ctor?.highlight ?? drawHighlight
    overlayer.remove(TTS_HIGHLIGHT_KEY)
    overlayer.add(TTS_HIGHLIGHT_KEY, range, draw as (rects: DOMRectList, opts: unknown) => Element, {
      color: TTS_HIGHLIGHT_COLOR,
    })
  } catch {
    // Overlayer may not be attached yet on the very first paint; safe to ignore.
  }
}

function clearHighlight() {
  try {
    const contents = rendererRef?.getContents?.() ?? []
    for (const content of contents) content.overlayer?.remove(TTS_HIGHLIGHT_KEY)
  } catch {
    // Ignore - overlayer may have been torn down already.
  }
}

function scrollRangeIntoView(range: Range) {
  if (!rendererRef) return
  try {
    void rendererRef.scrollToAnchor?.(range.cloneRange(), false)
  } catch {
    // Range can become stale while a chapter is being redrawn; ignore.
  }
}

export function useFoliateTts() {
  function setFoliateSource(doc: Document, viewEl: HTMLElement) {
    foliateReady.value = false
    chapterBlockRanges = []
    cachedVisibleRange = null

    relocateCleanup?.()
    const onRelocate = (evt: Event) => {
      const range = (evt as CustomEvent).detail?.range as Range | undefined
      if (range) cachedVisibleRange = range
    }
    viewEl.addEventListener('relocate', onRelocate)
    relocateCleanup = () => viewEl.removeEventListener('relocate', onRelocate)

    const foliateView = viewEl as FoliateViewElement
    foliateViewRef = foliateView
    rendererRef = foliateView.renderer ?? null
    chapterDoc = doc
    chapterBlockRanges = collectBlockRanges(doc)
    blockRangesByDoc.set(doc, chapterBlockRanges)

    // Toggle ready on a later tick so per-chapter watchers observe a real
    // false -> true transition and re-run the highlight sync after each load.
    void Promise.resolve().then(() => {
      foliateReady.value = true
    })
  }

  function clearFoliateSource() {
    clearHighlight()
    relocateCleanup?.()
    relocateCleanup = null
    rendererRef = null
    foliateViewRef = null
    chapterDoc = null
    chapterBlockRanges = []
    cachedVisibleRange = null
    foliateReady.value = false
  }

  function getVisibleRange(): Range | null {
    return cachedVisibleRange
  }

  // Find the paragraph/block index that contains (or starts at) a range. Uses
  // the same boundary comparison Foliate's TTS.from() uses to locate a block.
  // On a spread the range may be on the other page, a chapter document of its own.
  function getBlockIndexForRange(range: Range | null): number {
    if (!range) return -1
    const rangeDoc = range.startContainer?.ownerDocument ?? range.commonAncestorContainer?.ownerDocument
    const doc = !rangeDoc || rangeDoc === chapterDoc ? chapterDoc : shownDocument((content) => content.doc === rangeDoc)
    const ranges = doc ? blockRangesOf(doc) : []
    if (ranges.length === 0) return -1
    try {
      for (let i = 0; i < ranges.length; i++) {
        if (range.compareBoundaryPoints(Range.END_TO_START, ranges[i]!) <= 0) return i
      }
    } catch {
      return -1
    }
    return -1
  }

  /** Whether a section is laid out now: one page, or either page of a fixed layout spread. */
  function showsSection(sectionIndex: number): boolean {
    return shownDocument((content) => content.index === sectionIndex) !== null
  }

  /** Makes a section on screen the one blocks are highlighted in; false when it is not on screen. */
  function followSection(sectionIndex: number): boolean {
    const doc = shownDocument((content) => content.index === sectionIndex)
    if (!doc) return false
    if (doc !== chapterDoc) {
      chapterBlockRanges = blockRangesOf(doc)
      chapterDoc = doc
    }
    return true
  }

  /** Where a spoken block starts in the laid-out chapter, for the reading aids to follow. */
  function blockStart(blockIndex: number): Node | null {
    return chapterBlockRanges[blockIndex]?.startContainer ?? null
  }

  function highlightBlock(blockIndex: number, scrollIntoView = true): boolean {
    const range = chapterBlockRanges[blockIndex]
    if (!range) return false
    applyHighlight(range)
    if (scrollIntoView) scrollRangeIntoView(range)
    return true
  }

  function showResumeHighlightFromBlock(chapterIndex: number, blockIndex: number, currentChapterIndex: number): boolean {
    const laidOut = rendererRef?.getContents?.()?.some((content) => content.index === chapterIndex) ?? false
    const onScreen = laidOut ? followSection(chapterIndex) : chapterIndex === currentChapterIndex
    if (!onScreen) return false
    return highlightBlock(Math.max(0, blockIndex), false)
  }

  function showResumeHighlightFromCfi(cfi: string): boolean {
    if (!foliateViewRef || !cfi || /^tts:\d+:\d+$/.test(cfi)) return false
    const resolved = foliateViewRef.resolveCFI?.(cfi)
    const index = resolved?.index
    const anchor = resolved?.anchor
    if (typeof index !== 'number' || typeof anchor !== 'function') return false
    const content = rendererRef?.getContents?.()?.find((x) => x.index === index)
    if (!content?.doc || !followSection(index)) return false
    try {
      const range = anchor(content.doc)
      const blockIndex = getBlockIndexForRange(range)
      if (blockIndex >= 0) return highlightBlock(blockIndex, false)
      applyHighlight(range)
      return true
    } catch {
      return false
    }
  }

  async function getServerTextBlocks(bookFileId: number, chapterIndex: number): Promise<string[]> {
    const chapterText = await ttsApi.getChapterText(bookFileId, chapterIndex)
    // Each server "sentence" entry is already one paragraph-level block, produced
    // by the same block segmentation Foliate uses. Keep them 1:1 so the audio
    // block index matches the highlighted paragraph index exactly.
    return chapterText.sentences.map((s) => s.text)
  }

  return {
    foliateReady,
    setFoliateSource,
    clearFoliateSource,
    getVisibleRange,
    getBlockIndexForRange,
    showsSection,
    followSection,
    highlightBlock,
    blockStart,
    showResumeHighlightFromCfi,
    showResumeHighlightFromBlock,
    clearHighlight,
    getServerTextBlocks,
  }
}
