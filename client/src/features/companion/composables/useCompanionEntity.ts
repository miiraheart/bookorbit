import { ref, toValue, watch, type MaybeRefOrGetter } from 'vue'
import type { CompanionEntityDetail } from '@bookorbit/types'
import { getCompanionEntity } from '../api/companion.api'

/** One entity, cut at her place. `missing` when the server does not know it there. */
export function useCompanionEntity(bookId: MaybeRefOrGetter<number>, id: MaybeRefOrGetter<string>, revision: MaybeRefOrGetter<number>) {
  const detail = ref<CompanionEntityDetail | null>(null)
  const missing = ref(false)
  const loading = ref(false)
  const failed = ref(false)
  let asked = 0

  async function load() {
    const ask = ++asked
    detail.value = null
    missing.value = false
    loading.value = true
    failed.value = false
    try {
      const answer = await getCompanionEntity(toValue(bookId), toValue(id))
      if (ask !== asked) return
      detail.value = answer
      missing.value = answer === null
    } catch {
      if (ask === asked) failed.value = true
    } finally {
      if (ask === asked) loading.value = false
    }
  }

  watch([() => toValue(bookId), () => toValue(id), () => toValue(revision)], load, { immediate: true })

  return { detail, missing, loading, failed, load }
}
