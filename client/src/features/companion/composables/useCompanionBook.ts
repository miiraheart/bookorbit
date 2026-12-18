import { ref, toValue, watch, type MaybeRefOrGetter } from 'vue'
import { toast } from 'vue-sonner'
import type { CompanionBookOverview, CompanionPositionRequest } from '@bookorbit/types'
import { ApiError, errorMessage } from '@/lib/api-json'
import { getCompanionOverview, setCompanionPosition } from '../api/companion.api'
import { COMPANION_MESSAGE_ROOT } from '../i18n'
import { useCompanionText } from './useCompanionText'

/** One book's Constellations overview, and setting where she is in it. */
export function useCompanionBook(bookId: MaybeRefOrGetter<number>) {
  const { ct } = useCompanionText()
  const overview = ref<CompanionBookOverview | null>(null)
  const loading = ref(false)
  const failed = ref(false)
  const saving = ref(false)
  /** Bumped after every change of place, so lists cut at the old place load again. */
  const revision = ref(0)
  let asked = 0

  async function load() {
    const ask = ++asked
    loading.value = true
    failed.value = false
    try {
      const answer = await getCompanionOverview(toValue(bookId))
      if (ask === asked) overview.value = answer
    } catch {
      if (ask !== asked) return
      // Never keep showing a cut she may have just moved back from.
      overview.value = null
      failed.value = true
    } finally {
      if (ask === asked) loading.value = false
    }
  }

  async function setPosition(request: CompanionPositionRequest): Promise<boolean> {
    saving.value = true
    try {
      await setCompanionPosition(toValue(bookId), request)
      toast.success(ct('position.saved'))
      overview.value = null
      revision.value += 1
      await load()
      return true
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        toast.error(ct('position.jumpChanged'))
        await load()
        return false
      }
      toast.error(errorMessage(error, `${COMPANION_MESSAGE_ROOT}.position.failed`))
      return false
    } finally {
      saving.value = false
    }
  }

  watch(
    () => toValue(bookId),
    () => {
      overview.value = null
      void load()
    },
    { immediate: true },
  )

  return { overview, loading, failed, saving, revision, load, setPosition }
}
