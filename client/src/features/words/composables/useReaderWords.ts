import { onMounted, ref, watch } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import { WORD_HIGHLIGHT_COLOR, type SavedLemma } from '@bookorbit/types'
import { wordsApi } from '../api/words.api'
import { cleanWordRange, wordRangeAt } from '../lib/sentence'
import { clearSavedWords, formsToUnderline, paintSavedWords, savedWordRanges } from '../lib/underline'
import { useWordPopup, type WordAnchor, type WordPopupOptions } from './useWordPopup'
import { useWordSession } from './useWordSession'

/** The parts of the foliate view the words feature uses. */
export interface WordsView {
  getCFI?: (index: number, range: Range) => string | null
  renderer?: { getContents?: () => { index: number; doc?: Document }[] }
}

export interface ReaderWordsOptions extends Omit<WordPopupOptions, 'onSaved'> {
  getView: () => WordsView | null
  /** A word the reader is selecting with the system selection already opens the selection menu. */
  onOpen?: () => void
}

const DOUBLE_TAP_MS = 320
const DOUBLE_TAP_DISTANCE = 24

/** Where a range sits on the app's screen, for placing the popup next to it. */
export function anchorOf(range: Range): WordAnchor {
  const rect = range.getBoundingClientRect()
  const frame = range.startContainer.ownerDocument?.defaultView?.frameElement?.getBoundingClientRect()
  const dx = frame?.left ?? 0
  const dy = frame?.top ?? 0
  return { x: dx + rect.left + rect.width / 2, top: dy + rect.top, bottom: dy + rect.bottom }
}

/** Words in the EPUB reader: the popup, double-tap to look up, the lesson, and underlined saved words. */
export function useReaderWords(options: ReaderWordsOptions) {
  const session = useWordSession()
  const underline = useLocalStorage('words:underline', true)
  const lemmas = ref<SavedLemma[]>([])
  const attached = new WeakSet<Document>()

  const popup = useWordPopup({ ...options, onSaved: () => void refreshLemmas() })

  function docs(): { index: number; doc: Document }[] {
    return (options.getView()?.renderer?.getContents?.() ?? []).flatMap((c) => (c.doc ? [{ index: c.index, doc: c.doc }] : []))
  }

  function cfiOf(range: Range): string | null {
    const doc = range.startContainer.ownerDocument
    const content = docs().find((c) => c.doc === doc)
    if (!content) return null
    try {
      return options.getView()?.getCFI?.(content.index, range) ?? null
    } catch {
      return null
    }
  }

  function openRange(range: Range, cfi?: string | null) {
    options.onOpen?.()
    void popup.openFor(range, cfi ?? cfiOf(range), anchorOf(range))
  }

  function repaint() {
    const forms = underline.value ? formsToUnderline(lemmas.value) : new Set<string>()
    for (const { doc } of docs()) {
      if (forms.size === 0) clearSavedWords(doc)
      else paintSavedWords(doc, savedWordRanges(doc, forms), WORD_HIGHLIGHT_COLOR)
    }
  }

  async function refreshLemmas() {
    try {
      lemmas.value = await wordsApi.lemmas(options.bookId)
    } catch {
      lemmas.value = []
    }
    repaint()
  }

  /** Double-click selects a word on a computer; on a touch screen two quick taps on a word do it. */
  function attach(doc: Document) {
    if (attached.has(doc)) return
    attached.add(doc)
    doc.addEventListener('dblclick', () => {
      const selection = doc.getSelection()
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return
      const range = cleanWordRange(selection.getRangeAt(0))
      if (!range || range.toString().trim().split(/\s+/).length > 4) return
      openRange(range)
    })
    let last: { at: number; x: number; y: number } | null = null
    doc.addEventListener('pointerup', (event) => {
      if (event.pointerType !== 'touch') return
      const now = event.timeStamp
      const near = last && now - last.at < DOUBLE_TAP_MS && Math.hypot(event.clientX - last.x, event.clientY - last.y) < DOUBLE_TAP_DISTANCE
      last = near ? null : { at: now, x: event.clientX, y: event.clientY }
      if (!near) return
      const range = wordRangeAt(doc, event.clientX, event.clientY)
      if (range) openRange(range)
    })
  }

  function onChapterLoad(doc: Document) {
    attach(doc)
    requestAnimationFrame(repaint)
  }

  watch(underline, repaint)
  onMounted(() => {
    void refreshLemmas()
    if (!session.loaded.value) void session.load().catch(() => undefined)
  })

  return { popup, session, underline, lemmas, openRange, onChapterLoad, refreshLemmas }
}
