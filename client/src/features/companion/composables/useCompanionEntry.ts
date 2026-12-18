import { ref, toValue, watch, type MaybeRefOrGetter } from 'vue'
import type { CompanionEntry } from '@bookorbit/types'
import { useAppInfo } from '@/features/settings/composables/useAppInfo'
import { getCompanionEntry } from '../api/companion.api'

/**
 * What a book's Constellations link shows. Asked only on servers that serve or build story guides;
 * a failed ask hides the link instead of showing an error on a page about something else.
 */
export function useCompanionEntry(bookId: MaybeRefOrGetter<number | null>) {
  const { storyGuides } = useAppInfo()
  const entry = ref<CompanionEntry | null>(null)
  let asked = 0

  async function load() {
    const id = toValue(bookId)
    const ask = ++asked
    entry.value = null
    if (id === null || !storyGuides.value || (!storyGuides.value.served && !storyGuides.value.building)) return
    try {
      const answer = await getCompanionEntry(id)
      if (ask === asked) entry.value = answer
    } catch {
      if (ask === asked) entry.value = null
    }
  }

  watch([() => toValue(bookId), storyGuides], load, { immediate: true })

  return { entry, load }
}
