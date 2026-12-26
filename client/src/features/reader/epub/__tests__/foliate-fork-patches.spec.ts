import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Every edit this fork made to the vendored foliate files carries a `// BookOrbit:` comment. Each one
 * is listed here with the code it guards, so an upstream update that drops or reorders a patch fails
 * here instead of silently in the reader. A new patch is added to this list in the same change.
 */
type Patch = { file: FoliateFile; marker: string; anchors: string[] }
type FoliateFile = 'epub.js' | 'epubcfi.js' | 'paginator.js' | 'view.js'

const PATCHES: Patch[] = [
  { file: 'epub.js', marker: 'the length of each overlay (`media:duration`', anchors: ['for (const [ref, els] of refines) {'] },
  { file: 'epub.js', marker: 'a tenth of a second of silence, played inside', anchors: ['let silentClipURL'] },
  { file: 'epub.js', marker: 'a word stays marked through a pause shorter than', anchors: ['const GAP_HOLD_SECONDS = 0.25'] },
  { file: 'epub.js', marker: 'the next chapter is played on without a seek', anchors: ['const CONTIGUOUS_SECONDS = 0.5'] },
  { file: 'epub.js', marker: 'a narration file this large or larger (or of unknown', anchors: ['const STREAM_MIN_BYTES ='] },
  { file: 'epub.js', marker: 'a file whose stream failed twice is downloaded', anchors: ['const STREAM_RETRY_MS ='] },
  { file: 'epub.js', marker: 'a streamed file still waiting for data this long', anchors: ['const STALL_MS ='] },
  { file: 'epub.js', marker: 'a SMIL or audio file that could not be read', anchors: ['class MediaOverlayLoadError extends Error {}'] },
  { file: 'epub.js', marker: '`<seq epub:type>` values that group a whole part', anchors: ['const STRUCTURAL_SEQ_TYPES ='] },
  { file: 'epub.js', marker: 'one audio element lives as long as the overlay', anchors: ['#source = null'] },
  { file: 'epub.js', marker: 'moves still in flight, counted per playback id', anchors: ['#pending = new Map()'] },
  { file: 'epub.js', marker: 'a pause asked for while a move was still looking', anchors: ['#pauseHeld = false'] },
  { file: 'epub.js', marker: 'the move to repeat when Play is pressed after', anchors: ['#retry = null'] },
  {
    file: 'epub.js',
    marker: '`#streamed` when the current source plays from',
    anchors: [
      '#streamed = false',
      '#streamFailed = new Map()',
      '#recovering = null',
      '#needsRecovery = null',
      '#flowing = false',
      '#waiting = false',
    ],
  },
  {
    file: 'epub.js',
    marker: 'a stream that failed (an error, or data that',
    anchors: [
      '#recoverStream() {',
      'const again = this.#recovering?.src === src && this.#recovering.epoch === this.#moveEpoch',
      'this.#needsRecovery = src',
      "audio.addEventListener('progress', () => this.#onProgress())",
      '#armStall() {',
      'await (recover ? this.book.recoverMedia?.() : this.book.prepareMedia?.())',
    ],
  },
  { file: 'epub.js', marker: 'the URL a file streams from, or null to download', anchors: ['#streamURL(src) {'] },
  { file: 'epub.js', marker: 'a streamed next file is not downloaded ahead', anchors: ['#warm(src) {', 'if (this.#warming?.src === src) return'] },
  { file: 'epub.js', marker: 'a rejection from a play() of an older move or', anchors: ['#playAudio() {'] },
  { file: 'epub.js', marker: 'a streamed book also gives `getMediaUrl`', anchors: ['this.getMediaUrl = getMediaUrl'] },
  { file: 'epub.js', marker: 'skips wait for the move before them (a start or', anchors: ['#lastMove = Promise.resolve()', '#moveEpoch = 0'] },
  {
    file: 'epub.js',
    marker: 'the SMIL `narrates` read last, reused when the tap',
    anchors: ['#probed = null', 'if (this.#probed?.item === item) return this.#probed.entries'],
  },
  {
    file: 'epub.js',
    marker: 'the exact time the last skip aimed at, kept even when',
    anchors: ['#aimed = null', 'this.#aimed = at === null ? null : { sectionIndex: this.#sectionIndex, audioIndex, at }'],
  },
  { file: 'epub.js', marker: 'parsing is separate from assigning, so the next', anchors: ['async #parseSMIL(item) {'] },
  { file: 'epub.js', marker: 'only the `<seq>` a par sits in directly, nested', anchors: ['const sentenceOf = ($par) => {'] },
  { file: 'epub.js', marker: 'the SMIL of a section, read (or reused) without', anchors: ['async #sectionEntries(section, playbackId) {'] },
  { file: 'epub.js', marker: "errors carry a code ('blocked' when the browser", anchors: ['#error(code, cause) {'] },
  { file: 'epub.js', marker: 'a failed move of the current playback pauses it', anchors: ['#fail(playbackId, cause, retry = null) {'] },
  { file: 'epub.js', marker: "'statechange' reports what the audio element", anchors: ['#report(state) {'] },
  { file: 'epub.js', marker: '`gap` is true when narration only pauses between', anchors: ['#unhighlight(gap = false) {'] },
  { file: 'epub.js', marker: "called synchronously from the reader's tap", anchors: ['unlock() {'] },
  { file: 'epub.js', marker: 'one idempotent step of the narration clock', anchors: ['#tick() {'] },
  { file: 'epub.js', marker: 'fetches the next audio file while this one plays', anchors: ['async #preloadNext() {'] },
  {
    file: 'epub.js',
    marker: 'one audio element for every file: the same file',
    anchors: ['#play(audioIndex, itemIndex, playbackId = ++this.#playbackId'],
  },
  { file: 'epub.js', marker: 'the session only moves once a place is found', anchors: ['async #startSection(sectionIndex, filter, playbackId'] },
  {
    file: 'epub.js',
    marker: 'starting is also how a running session moves',
    anchors: ['async start(sectionIndex, filter = () => true, playbackId = ++this.#playbackId)'],
  },
  { file: 'epub.js', marker: 'puts narration at a place, paused, without loading', anchors: ['async cue(sectionIndex, filter = () => true) {'] },
  { file: 'epub.js', marker: 'a start that found no place leaves the session', anchors: ['#keepPlace() {'] },
  {
    file: 'epub.js',
    marker: 'false when there is nothing to play yet',
    anchors: ['resume() {', 'this.#replay(this.#audioIndex, this.#itemIndex, aimed)', '#resumeAudio() {'],
  },
  { file: 'epub.js', marker: 'the chapter being narrated, read-only, for the', anchors: ['narratedChapter() {'] },
  { file: 'epub.js', marker: 'where narration is, for time left: the position', anchors: ['#clock() {'] },
  { file: 'epub.js', marker: 'previous and next step by sentence when the', anchors: ['#sentenceStart(audioIndex, itemIndex) {'] },
  {
    file: 'epub.js',
    marker: 'next steps a whole sentence when the overlay groups',
    anchors: ['next() {', "if (this.#reported === 'ended') return", 'while (sentence && this.#entries[a]?.items[i].sentence === sentence)'],
  },
  {
    file: 'epub.js',
    marker: 'moves narration by seconds of its audio, from chapter',
    anchors: ['seekBy(seconds) {', 'async #skip(seconds, mark) {', 'await this.#play(audioIndex, itemIndex, playbackId, false, at)'],
  },
  { file: 'epub.js', marker: 'whether `filter` accepts a narrated item of this section', anchors: ['async narrates(sectionIndex, filter) {'] },
  { file: 'epub.js', marker: 'the default rate too, so the next file of the', anchors: ['this.#audio.defaultPlaybackRate = rate'] },
  {
    file: 'epubcfi.js',
    marker: 'elements the reader wraps around text for display',
    anchors: ["export const READER_INERT_ATTRIBUTE = 'data-bo-inert'"],
  },
  {
    file: 'epubcfi.js',
    marker: 'a range boundary set on a reader-inert wrapper itself',
    anchors: ['const intoInertWrapper = (node, offset, filter) => {', ';[node, offset] = intoInertWrapper(node, offset, filter)'],
  },
  {
    file: 'epubcfi.js',
    marker: 'a skipped (reader inert) parent is passed through',
    anchors: ['let { parentNode } = node', 'filter(parentNode) === NodeFilter.FILTER_SKIP'],
  },
  {
    file: 'epubcfi.js',
    marker: 'locations skip reader wrappers unless a caller',
    anchors: ['export const fromRange = (range, filter = skipReaderInert) => {'],
  },
  {
    file: 'epubcfi.js',
    marker: 'a start on the boundary of two text nodes of a chunk',
    anchors: ['const partsToNode = (node, parts, filter, atStart = false) => {', 'const start = partsToNode(root, startParts[0], filter, true)'],
  },
  {
    file: 'epubcfi.js',
    marker: 'the end of a point resolves to the end of the earlier text node',
    anchors: ['range.comparePoint(end.node, end.offset) < 0) range.collapse(true)'],
  },
  {
    file: 'epubcfi.js',
    marker: 'resolving a location skips reader wrappers',
    anchors: ['export const toRange = (doc, parts, filter = skipReaderInert) => {'],
  },
  {
    file: 'paginator.js',
    marker: 'read-along holds the narrated sentence at a chosen height',
    anchors: ['scrollToOffset(offset, smooth = false) {', "this.#afterScroll('follow')"],
  },
  {
    file: 'view.js',
    marker: 'two-level read-along marking. The narrated item',
    anchors: [
      "const NS_EPUB = 'http://www.idpf.org/2007/ops'",
      'export class MediaOverlayMarks {',
      "static sentenceClass = 'bo-read-along-sentence'",
      "static wordClass = 'bo-read-along-word'",
    ],
  },
  { file: 'view.js', marker: '`media` carries the sign-in refreshes a streamed', anchors: ['export const makeStreamingBook = async'] },
  {
    file: 'view.js',
    marker: 'marking goes through MediaOverlayMarks',
    anchors: ['const marks = new MediaOverlayMarks(activeClass, playbackActiveClass)', 'marks.miss(generation)'],
  },
  {
    file: 'view.js',
    marker: 'following the voice relocates the page',
    anchors: [
      'const follower = this.mediaOverlayFollower',
      'if (holdsTextSelection(this.renderer)) mark()',
      'follower?.keepsPlace(resolved.index)',
      'follower?.follow(el, true)',
    ],
  },
  { file: 'view.js', marker: 'the reader’s text aids replace text nodes', anchors: ['redrawSearchResults() {'] },
  {
    file: 'paginator.js',
    marker: 'a place in a text node of one or two characters',
    anchors: ['const nearestLetter = (textNode, offset) => {'],
  },
  {
    file: 'paginator.js',
    marker: 'the nearest letter, where upstream returned the whole parent',
    anchors: ['else return nearestLetter(endContainer, endOffset) ?? endContainer.parentNode'],
  },
  {
    file: 'paginator.js',
    marker: 'an anchor of the paginator, when it is a place in this document',
    anchors: ['export const anchorIn = (anchor, doc) => {'],
  },
  {
    file: 'paginator.js',
    marker: 'one range for every text node',
    anchors: ['export const getVisibleRange = (doc, start, end, mapRect) => {'],
  },
  {
    file: 'paginator.js',
    marker: 'only a move sends the scroll event this waits for',
    anchors: [
      'else if (moved && this.scrolled) this.#justAnchored = true',
      'this.#afterScroll(reason, false)',
      'this.#afterScroll(reason, element[scrollProp] !== from)',
    ],
  },
  {
    file: 'paginator.js',
    marker: 'where the last relocation left the view',
    anchors: ['#settledAt = null', 'this.#settledAt = this.#container[this.scrollProp]'],
  },
  { file: 'paginator.js', marker: 'the place a reflow comes back to', anchors: ['get place() {'] },
  { file: 'paginator.js', marker: 'the reader’s text aids replace text nodes, which collapses', anchors: ['reanchor(anchor) {'] },
]

/**
 * Upstream lines the fork's own code relies on without patching them: the line length limit
 * (comfort/lib/line-length.ts) repeats the paginator's column sums, and following the voice
 * (useReadAlongFollow.ts) reads `start`, `size`, `viewSize` and the relocation reasons. If these
 * change upstream, those two must change with them.
 */
const UPSTREAM_CONTRACT: { file: FoliateFile; line: string; usedBy: string }[] = [
  { file: 'paginator.js', line: 'const gap = (-g / (g - 1)) * size', usedBy: 'line-length.ts' },
  { file: 'paginator.js', line: 'const divisor = Math.min(maxColumnCount, Math.ceil(size / maxInlineSize))', usedBy: 'line-length.ts' },
  { file: 'paginator.js', line: 'const columnWidth = size / divisor - gap', usedBy: 'line-length.ts' },
  { file: 'paginator.js', line: 'const columnWidth = maxInlineSize', usedBy: 'line-length.ts (scrolled)' },
  { file: 'paginator.js', line: '--_max-width: calc(var(--_max-inline-size) * var(--_max-column-count-spread));', usedBy: 'line-length.ts' },
  { file: 'paginator.js', line: 'minmax(0, calc(var(--_max-width) - var(--_gap)))', usedBy: 'line-length.ts' },
  { file: 'paginator.js', line: 'grid-column: 2 / 5;', usedBy: 'line-length.ts (the box spans both half gaps)' },
  { file: 'paginator.js', line: '--_max-column-count-portrait: 1;', usedBy: 'useReaderComfort.ts (one column when portrait)' },
  { file: 'paginator.js', line: "case 'max-inline-size':", usedBy: 'line-length.ts (the attribute re-renders)' },
  { file: 'paginator.js', line: "else this.#afterScroll('scroll')", usedBy: "useReadAlongFollow.ts (a settled reader scroll is 'scroll')" },
  {
    file: 'paginator.js',
    line: "if (reason !== 'selection' && reason !== 'navigation' && reason !== 'anchor') this.#anchor = range",
    usedBy: 'useReadAlongFollow.ts',
  },
  { file: 'paginator.js', line: '${margin}px 0', usedBy: 'useReadAlongFollow.ts (scrolled top padding is measured, not assumed)' },
]

const FOLIATE = `${resolve(__dirname, '../../../../../public/assets/foliate')}/`
const FILES: FoliateFile[] = ['epub.js', 'epubcfi.js', 'paginator.js', 'view.js']
const source = Object.fromEntries(FILES.map((file) => [file, readFileSync(`${FOLIATE}${file}`, 'utf8').split('\n')])) as Record<FoliateFile, string[]>
const MAX_LINES_TO_CODE = 12

function markerLines(file: FoliateFile): { line: number; text: string }[] {
  return source[file].flatMap((text, line) => (text.includes('BookOrbit:') ? [{ line, text: text.split('BookOrbit:')[1]!.trim() }] : []))
}

describe('fork patches in the vendored foliate files', () => {
  it.each(FILES)('lists every BookOrbit patch of %s, and no listed patch is missing', (file) => {
    const found = markerLines(file).map(({ text }) => text)
    const listed = PATCHES.filter((patch) => patch.file === file).map((patch) => patch.marker)
    expect(found.length).toBe(listed.length)
    for (const marker of listed) expect(found.filter((text) => text.startsWith(marker))).toHaveLength(1)
  })

  it.each(PATCHES.map((patch) => [patch.file, patch.marker, patch] as const))('%s keeps its patch "%s"', (file, marker, patch) => {
    const lines = source[file]
    const at = lines.findIndex((text) => text.includes(`BookOrbit: ${marker}`))
    expect(at).toBeGreaterThanOrEqual(0)
    const firstCode = lines.findIndex((text, index) => index > at && text.includes(patch.anchors[0]!))
    expect(firstCode - at).toBeGreaterThan(0)
    expect(firstCode - at).toBeLessThanOrEqual(MAX_LINES_TO_CODE)
    for (const anchor of patch.anchors) expect(lines.some((text) => text.includes(anchor))).toBe(true)
  })

  it.each(UPSTREAM_CONTRACT.map((entry) => [entry.file, entry.line, entry.usedBy] as const))('%s still has `%s` (%s)', (file, line) => {
    expect(source[file].some((text) => text.includes(line))).toBe(true)
  })
})
