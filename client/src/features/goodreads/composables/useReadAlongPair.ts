import { computed, reactive, ref } from 'vue'
import {
  isCancellableBookRequestStatus,
  normalizeReadAlongLanguage,
  type BookRequestMediaKind,
  type GoodreadsShelfRow,
  type ReleaseCandidateItem,
} from '@bookorbit/types'
import { useBookRequestActions } from '@/features/book-requests/composables/useBookRequests'
import { releaseKey, useReleasePicker } from '@/features/book-requests/composables/useReleasePicker'
import { possiblyOwnedError, type PossiblyOwnedRefusal } from '@/features/book-requests/possiblyOwned'
import { localizedRequestActionFailure } from '@/features/book-requests/requestActionFailure'
import { i18n } from '@/i18n'
import { errorMessage } from '@/lib/api-json'
import { cancelGoodreadsRequests } from '../api/goodreads.api'
import { startGoodreadsReadAlong, type ReadAlongRequest } from '../api/readAlong.api'
import { rankAudiobookReleases, rankEbookReleases, type ReadAlongHalfPick } from '../lib/readAlongPick'
import { canPickFor, type ReadAlongPlan, type ReadAlongStart } from '../lib/readAlongPlan'

export type GrabState = { state: 'idle' | 'sending' | 'sent' | 'failed'; reason: string | null }

const IDLE: GrabState = { state: 'idle', reason: null }

/**
 * The requests behind one "Download both" press, a pick per half from each search, and the two
 * grabs. Each half keeps its own grab outcome, so a retry never sends a half twice.
 */
export function useReadAlongPair(canManage: () => boolean) {
  const pickers = { audiobook: useReleasePicker(canManage), ebook: useReleasePicker(canManage) }
  const actions = useBookRequestActions(canManage)
  const requests = ref<ReadAlongRequest[]>([])
  const owned = ref<BookRequestMediaKind[]>([])
  const workLanguage = ref<string | null>(null)
  const starting = ref(false)
  const startError = ref<string | null>(null)
  /** The half the server held back because the shelf may already hold it, until it is asked anyway. */
  const held = ref<PossiblyOwnedRefusal | null>(null)
  const cancelling = ref(false)
  const chosen = reactive<Record<BookRequestMediaKind, string | null>>({ audiobook: null, ebook: null })
  const grabs = reactive<Record<BookRequestMediaKind, GrabState>>({ audiobook: { ...IDLE }, ebook: { ...IDLE } })

  const requestOf = (kind: BookRequestMediaKind) => requests.value.find((entry) => entry.mediaKind === kind) ?? null
  /** A joined half already being fetched or done is shown by its status, not picked again. */
  const pickable = (kind: BookRequestMediaKind) => canPickFor(requestOf(kind) ?? undefined, canManage())
  const created = computed(() => requests.value.filter((entry) => entry.created))

  function selected(half: ReadAlongHalfPick | null, kind: BookRequestMediaKind): ReleaseCandidateItem | null {
    if (!half) return null
    return half.ranked.find((release) => releaseKey(release) === chosen[kind]) ?? half.pick
  }

  const audio = computed(() => (pickable('audiobook') ? rankAudiobookReleases(pickers.audiobook.releases.value) : null))
  const audioRelease = computed(() => selected(audio.value, 'audiobook'))
  const ebook = computed(() =>
    pickable('ebook') ? rankEbookReleases(pickers.ebook.releases.value, audioRelease.value, { language: workLanguage.value }) : null,
  )
  const ebookRelease = computed(() => selected(ebook.value, 'ebook'))
  const releaseOf = (kind: BookRequestMediaKind) => (kind === 'audiobook' ? audioRelease.value : ebookRelease.value)
  const pickOf = (kind: BookRequestMediaKind) => (kind === 'audiobook' ? audio.value : ebook.value)
  const sameLanguage = computed(() => {
    const language = normalizeReadAlongLanguage(ebookRelease.value?.language)
    return language !== null && audioRelease.value !== null && language === normalizeReadAlongLanguage(audioRelease.value.language)
  })

  const toSend = computed(() => requests.value.filter((entry) => pickable(entry.mediaKind) && grabs[entry.mediaKind].state !== 'sent'))
  const searching = computed(() => requests.value.some((entry) => pickable(entry.mediaKind) && pickers[entry.mediaKind].loading.value))
  const sending = computed(() => requests.value.some((entry) => grabs[entry.mediaKind].state === 'sending'))
  const canSend = computed(
    () => !searching.value && !sending.value && toSend.value.length > 0 && toSend.value.every((entry) => releaseOf(entry.mediaKind) !== null),
  )
  const allSent = computed(
    () => requests.value.length > 0 && toSend.value.length === 0 && requests.value.some((entry) => grabs[entry.mediaKind].state === 'sent'),
  )

  let generation = 0
  let filing: { key: string; requests: Promise<ReadAlongRequest[]> } | null = null

  /** A press on a book whose earlier press is still filing waits for that one, so its requests stay "created". */
  function file(
    item: GoodreadsShelfRow,
    language: string | null,
    start: ReadAlongStart,
    anyway: readonly BookRequestMediaKind[],
  ): Promise<ReadAlongRequest[]> {
    const key = `${item.source}\u0000${item.key}`
    if (filing?.key === key) return filing.requests
    const current = { key, requests: startGoodreadsReadAlong(item, language, start, anyway) }
    filing = current
    const clear = () => {
      if (filing === current) filing = null
    }
    current.requests.then(clear, clear)
    return current.requests
  }

  /** A press closed before its requests came back still files them, but searches nothing. */
  function stop() {
    generation++
  }

  function reset() {
    requests.value = []
    starting.value = false
    startError.value = null
    held.value = null
    for (const kind of ['audiobook', 'ebook'] as const) {
      chosen[kind] = null
      grabs[kind] = { ...IDLE }
      pickers[kind].reset()
    }
  }

  async function search() {
    await Promise.all(requests.value.filter((entry) => pickable(entry.mediaKind)).map((entry) => pickers[entry.mediaKind].fetchReleases(entry.id)))
  }

  /** `anyway` names the halves asked for past the "already in your library" check. */
  async function open(
    item: GoodreadsShelfRow,
    plan: Exclude<ReadAlongPlan, { kind: 'none' }>,
    language: string | null,
    anyway: readonly BookRequestMediaKind[] = [],
  ) {
    const mine = ++generation
    reset()
    owned.value = plan.owned
    workLanguage.value = language
    if (plan.kind === 'resume') {
      requests.value = Object.entries(plan.requests).map(([kind, state]) => ({
        mediaKind: kind as BookRequestMediaKind,
        id: state.id,
        status: state.status,
        selfServe: state.selfServe === true,
        created: false,
      }))
    } else {
      starting.value = true
      try {
        const filed = await file(item, language, plan.submission, anyway)
        if (mine !== generation) return
        requests.value = filed
      } catch (reason) {
        if (mine === generation) {
          held.value = possiblyOwnedError(reason)
          startError.value = errorMessage(reason, 'goodreads.requestFailed')
        }
        return
      } finally {
        if (mine === generation) starting.value = false
      }
    }
    if (mine === generation) await search()
  }

  function choose(kind: BookRequestMediaKind, key: string) {
    chosen[kind] = key
  }

  async function send(kind: BookRequestMediaKind, fallback: string) {
    const request = requestOf(kind)
    const release = releaseOf(kind)
    if (!request || !release || grabs[kind].state === 'sent' || grabs[kind].state === 'sending') return
    grabs[kind] = { state: 'sending', reason: null }
    try {
      const outcome = await actions.grab(request.id, { indexerId: release.indexerId, releaseGuid: release.guid })
      const localized = outcome.item ? null : localizedRequestActionFailure(outcome)
      const reason = localized ? i18n.global.t(localized.key, localized.params) : (outcome.reason ?? fallback)
      grabs[kind] = outcome.item ? { state: 'sent', reason: null } : { state: 'failed', reason }
    } catch {
      grabs[kind] = { state: 'failed', reason: fallback }
    }
  }

  async function sendAll(fallback: string) {
    if (!canSend.value) return
    await Promise.all(toSend.value.map((entry) => send(entry.mediaKind, fallback)))
  }

  /** Only what this press created, never a half that already sent, and only while it can still be cancelled. */
  async function cancel(): Promise<number> {
    const ids = created.value
      .filter((entry) => grabs[entry.mediaKind].state !== 'sent' && isCancellableBookRequestStatus(entry.status))
      .map((entry) => entry.id)
    if (ids.length === 0) return 0
    cancelling.value = true
    try {
      const result = await cancelGoodreadsRequests(ids)
      return result.updated.length
    } finally {
      cancelling.value = false
    }
  }

  return {
    pickers,
    requests,
    owned,
    starting,
    startError,
    held,
    cancelling,
    grabs,
    created,
    searching,
    sending,
    canSend,
    allSent,
    requestOf,
    pickable,
    pickOf,
    releaseOf,
    sameLanguage,
    stop,
    open,
    choose,
    send,
    sendAll,
    cancel,
    reset,
  }
}

export type ReadAlongPair = ReturnType<typeof useReadAlongPair>
