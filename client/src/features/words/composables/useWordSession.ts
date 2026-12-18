import { ref } from 'vue'
import type { WordSession } from '@bookorbit/types'
import { wordsApi } from '../api/words.api'

const active = ref<WordSession | null>(null)
const loaded = ref(false)

/** The lesson running now, shared by the reader toolbar, the popup and the Words page. */
export function useWordSession() {
  async function load(): Promise<void> {
    try {
      active.value = (await wordsApi.activeSession()).session
    } finally {
      loaded.value = true
    }
  }

  async function start(title?: string): Promise<WordSession> {
    active.value = await wordsApi.startSession(title)
    return active.value
  }

  async function stop(): Promise<void> {
    if (!active.value) return
    await wordsApi.updateSession(active.value.id, { end: true })
    active.value = null
  }

  return { active, loaded, load, start, stop }
}
