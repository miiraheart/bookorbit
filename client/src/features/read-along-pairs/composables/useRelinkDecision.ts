import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import type { ReadAlongRelinkProposal } from '@bookorbit/types'

import { ApiError, errorMessage } from '@/lib/api-json'
import { acceptRelink, dismissRelink } from '../api/read-along-pairs.api'

/**
 * Answers a proposed move of a read-along pair, with its toast. `changed`: the server refused because
 * the proposal moved on since the page loaded, so the caller reads it again; `failed`: nothing changed.
 */
export function useRelinkDecision() {
  const { t } = useI18n()
  const busyBookId = ref<number | null>(null)

  async function decide(proposal: ReadAlongRelinkProposal, accept: boolean): Promise<'done' | 'changed' | 'failed'> {
    if (busyBookId.value !== null) return 'failed'
    busyBookId.value = proposal.audiobookBookId
    try {
      if (accept) {
        await acceptRelink(proposal.audiobookBookId, proposal.toEbookBookId)
        toast.success(
          t('tools.readAlong.toast.relinked', { title: proposal.toTitle ?? t('tools.readAlong.sheet.ebookNumber', { id: proposal.toEbookBookId }) }),
        )
      } else {
        await dismissRelink(proposal.audiobookBookId, proposal.toEbookBookId)
        toast.success(t('tools.readAlong.toast.relinkDismissed'))
      }
      return 'done'
    } catch (reason) {
      toast.error(errorMessage(reason, 'tools.readAlong.errors.relink'))
      return reason instanceof ApiError && reason.status === 409 ? 'changed' : 'failed'
    } finally {
      busyBookId.value = null
    }
  }

  return {
    busyBookId,
    accept: (proposal: ReadAlongRelinkProposal) => decide(proposal, true),
    dismiss: (proposal: ReadAlongRelinkProposal) => decide(proposal, false),
  }
}
