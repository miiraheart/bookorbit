import { computed, reactive, ref, shallowRef } from 'vue'
import { toast } from 'vue-sonner'
import { WORD_HIGHLIGHT_COLOR, WORD_HIGHLIGHT_STYLE, type Word, type WordAiKind, type WordLookupResult, type WordStatus } from '@bookorbit/types'
import { wordsApi, WordsApiError } from '../api/words.api'
import { wordContext, type WordContext } from '../lib/sentence'
import { useAnki } from './useAnki'
import { useWordSession } from './useWordSession'
import { useWordsI18n } from '../i18n'

export interface WordAnchor {
  x: number
  top: number
  bottom: number
}

export interface WordPopupOptions {
  bookId: number
  fileId: number
  /** The book has narration, so the sentence can be played. */
  hasNarration: () => boolean
  chapterTitle: () => string | null
  /** Draws and stores the vocab highlight; returns its id, or null when it could not be saved. */
  saveHighlight: (data: {
    cfi: string
    text: string
    color: string
    style: string
    note: string
    chapterTitle: string | null
  }) => Promise<number | null>
  /** Takes back a highlight the popup drew when the word itself could not be saved. */
  removeHighlight: (id: number) => Promise<void>
  /** Called after a word is saved, to refresh underlines. */
  onSaved?: (word: Word) => void
}

interface AiState {
  loading: boolean
  text: string | null
  error: string | null
}

const info = shallowRef<{ aiEnabled: boolean } | null>(null)

/** The word popup in the reader: Reverso lookup with its conjugation, AI buttons, save, status and the sentence clip. */
export function useWordPopup(options: WordPopupOptions) {
  const { wt } = useWordsI18n()
  const session = useWordSession()
  const anki = useAnki()

  const open = ref(false)
  const target = shallowRef<(WordContext & { cfi: string | null; anchor: WordAnchor }) | null>(null)
  const result = shallowRef<WordLookupResult | null>(null)
  const loading = ref(false)
  const error = ref<string | null>(null)
  const ai = reactive<Record<WordAiKind, AiState>>({
    define: { loading: false, text: null, error: null },
    explain: { loading: false, text: null, error: null },
  })
  const saved = shallowRef<Word | null>(null)
  const saving = ref(false)
  let lookupId = 0
  let audio: HTMLAudioElement | null = null

  const lemma = computed(() => {
    const word = target.value?.word ?? ''
    return (result.value?.phrase ? word : (result.value?.lemma ?? word)).toLowerCase()
  })
  const aiEnabled = computed(() => info.value?.aiEnabled ?? false)
  /** Without Reverso's answer the word has no dictionary form yet, so saving waits for it. */
  const canSave = computed(() => !!result.value && result.value.provider.state === 'ok')
  const canPlay = computed(() => options.hasNarration() && !!target.value?.fragment)

  function reset() {
    result.value = null
    error.value = null
    for (const kind of ['define', 'explain'] as const) Object.assign(ai[kind], { loading: false, text: null, error: null })
    saved.value = null
  }

  /** Opens the popup for a word or phrase range in the chapter. */
  async function openFor(range: Range, cfi: string | null, anchor: WordAnchor): Promise<void> {
    const context = wordContext(range)
    if (!context) return
    reset()
    target.value = { ...context, fragment: options.hasNarration() ? context.fragment : null, cfi, anchor }
    open.value = true
    if (!info.value)
      void wordsApi
        .info()
        .then((value) => (info.value = value))
        .catch(() => undefined)
    await runLookup(false)
  }

  /** "Try again now" after Reverso failed: asks it at once instead of waiting out its rest. */
  function retry(): Promise<void> {
    return runLookup(true)
  }

  async function runLookup(retryNow: boolean): Promise<void> {
    const t = target.value
    if (!t) return
    loading.value = true
    error.value = null
    const id = ++lookupId
    try {
      const looked = await wordsApi.lookup({ word: t.word, sentence: t.sentence, wordPos: t.wordPos, ...(retryNow ? { retryNow } : {}) })
      if (id === lookupId) result.value = looked
      if (id === lookupId && t.cfi) await findSavedHere(id, t.cfi)
    } catch (e) {
      if (id === lookupId) error.value = e instanceof Error ? e.message : String(e)
    } finally {
      if (id === lookupId) loading.value = false
    }
  }

  /** A word already saved at this very spot opens as saved, so saving again cannot add a second highlight. */
  async function findSavedHere(id: number, cfi: string): Promise<void> {
    const found = await wordsApi.list({ q: lemma.value, bookId: options.bookId, pageSize: 20 }).catch(() => null)
    const word = found?.items.find((item) => item.lemma === lemma.value && item.occurrences.some((o) => o.cfi === cfi))
    if (word && id === lookupId) saved.value = word
  }

  function close() {
    open.value = false
    lookupId++
    audio?.pause()
  }

  async function askAi(kind: WordAiKind): Promise<void> {
    const t = target.value
    if (!t || ai[kind].loading) return
    Object.assign(ai[kind], { loading: true, error: null })
    try {
      ai[kind].text = (await wordsApi.ai({ kind, word: t.word, lemma: lemma.value, sentence: t.sentence })).text
    } catch (e) {
      ai[kind].error = e instanceof WordsApiError ? e.message : wt('aiFailed')
    } finally {
      ai[kind].loading = false
    }
  }

  async function save(): Promise<void> {
    const t = target.value
    if (!t || saving.value || saved.value || !canSave.value) return
    saving.value = true
    let drawn: number | null = null
    try {
      const translations = (result.value?.translations ?? []).slice(0, 3).map((tr) => tr.text)
      const note = translations.length ? `${lemma.value}: ${translations.join(', ')}` : lemma.value
      drawn = t.cfi
        ? await options.saveHighlight({
            cfi: t.cfi,
            text: t.word,
            color: WORD_HIGHLIGHT_COLOR,
            style: WORD_HIGHLIGHT_STYLE,
            note,
            chapterTitle: options.chapterTitle(),
          })
        : null
      const word = await wordsApi.save({
        lemma: lemma.value,
        pos: result.value?.pos ?? (result.value?.phrase ? 'phrase' : null),
        translations,
        surface: t.word,
        sentence: t.sentence,
        bookId: options.bookId,
        bookFileId: options.fileId,
        cfi: t.cfi,
        chapterTitle: options.chapterTitle(),
        fragment: t.fragment,
        annotationId: drawn,
        definition: ai.define.text,
      })
      saved.value = word
      const lesson = session.active.value
      toast.success(lesson ? wt('savedInLesson', { word: t.word, lesson: lesson.title }) : wt('savedToast', { word: t.word }))
      options.onSaved?.(word)
      if (anki.prefs.value.sendOnSave) void sendToAnki(word.id)
    } catch (e) {
      if (drawn !== null) await options.removeHighlight(drawn).catch(() => undefined)
      toast.error(e instanceof Error && e.message ? `${wt('saveFailed')}: ${e.message}` : wt('saveFailed'))
    } finally {
      saving.value = false
    }
  }

  async function sendToAnki(wordId: number): Promise<void> {
    const outcome = await anki.send({ ids: [wordId] })
    if (outcome.failure) toast.error(wt('anki.sendFailed', { reason: wt(`anki.failure.${outcome.failure}`, { message: outcome.message ?? '' }) }))
  }

  async function setStatus(status: WordStatus): Promise<void> {
    if (!saved.value) return
    try {
      saved.value = await wordsApi.update(saved.value.id, { status })
    } catch (e) {
      toast.error(e instanceof Error && e.message ? `${wt('statusFailed')}: ${e.message}` : wt('statusFailed'))
    }
  }

  async function play(): Promise<void> {
    const t = target.value
    if (!t?.fragment) return
    const occurrence = saved.value?.occurrences.find((o) => o.cfi === t.cfi)
    const path = occurrence?.hasAudio
      ? `/api/v1/words/occurrences/${occurrence.id}/audio`
      : wordsApi.clipPath(options.bookId, options.fileId, t.fragment)
    const blob = await wordsApi.blob(path).catch(() => null)
    if (!blob) {
      toast.error(wt('playFailed'))
      return
    }
    audio?.pause()
    const url = URL.createObjectURL(blob)
    audio = new Audio(url)
    audio.addEventListener('ended', () => URL.revokeObjectURL(url), { once: true })
    await audio.play().catch(() => toast.error(wt('playFailed')))
  }

  return {
    open,
    target,
    result,
    loading,
    error,
    ai,
    saved,
    saving,
    lemma,
    aiEnabled,
    canSave,
    canPlay,
    openFor,
    retry,
    close,
    askAi,
    save,
    setStatus,
    play,
  }
}

export type WordPopupController = ReturnType<typeof useWordPopup>
