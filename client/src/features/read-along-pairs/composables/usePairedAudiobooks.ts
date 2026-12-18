import { computed, onScopeDispose, shallowRef, watch, type ShallowRef } from 'vue'
import type { ReadAlongPairedAudiobook } from '@bookorbit/types'

import { fetchPairedAudiobooks, onReadAlongPairWrite } from '../api/read-along-pairs.api'

interface SharedLoad {
  ebookBookId: number
  users: number
  audiobooks: ShallowRef<ReadAlongPairedAudiobook[]>
  /** False until the first answer, so a caller never acts on an empty list it has not been given yet. */
  settled: ShallowRef<boolean>
  inFlight: Promise<void> | null
  again: boolean
  stopListening: () => void
}

/** One load per ebook while any part of the page shows it, so the action and the overflow menu ask once. */
const loads = new Map<number, SharedLoad>()

async function fetchInto(load: SharedLoad): Promise<void> {
  do {
    load.again = false
    try {
      load.audiobooks.value = (await fetchPairedAudiobooks(load.ebookBookId)).audiobooks
    } catch {
      load.audiobooks.value = []
    }
  } while (load.again)
  load.settled.value = true
}

function refresh(load: SharedLoad): Promise<void> {
  if (load.inFlight) {
    load.again = true
    return load.inFlight
  }
  load.inFlight = fetchInto(load).finally(() => {
    load.inFlight = null
  })
  return load.inFlight
}

/**
 * The audiobooks paired with an ebook, or none while `ebookBookId` is null. The answer is shared by
 * every caller showing the same ebook and asked again after a pair is written.
 */
export function usePairedAudiobooks(ebookBookId: () => number | null) {
  const current = shallowRef<SharedLoad | null>(null)

  function release(): void {
    const load = current.value
    if (!load) return
    current.value = null
    load.users -= 1
    if (load.users > 0) return
    load.stopListening()
    loads.delete(load.ebookBookId)
  }

  function follow(id: number | null): void {
    if (current.value?.ebookBookId === id) return
    release()
    if (id === null) return
    let load = loads.get(id)
    if (!load) {
      const created: SharedLoad = {
        ebookBookId: id,
        users: 0,
        audiobooks: shallowRef([]),
        settled: shallowRef(false),
        inFlight: null,
        again: false,
        stopListening: () => {},
      }
      created.stopListening = onReadAlongPairWrite(() => void refresh(created))
      loads.set(id, created)
      void refresh(created)
      load = created
    } else if (!load.inFlight) {
      // Joining a settled load asks again: a read-along built since its answer fires no pair write.
      void refresh(load)
    }
    load.users += 1
    current.value = load
  }

  watch(ebookBookId, follow, { immediate: true })
  onScopeDispose(release)

  return {
    audiobooks: computed(() => current.value?.audiobooks.value ?? []),
    settled: computed(() => current.value?.settled.value ?? true),
    reload: (): Promise<void> => (current.value ? refresh(current.value) : Promise.resolve()),
  }
}
