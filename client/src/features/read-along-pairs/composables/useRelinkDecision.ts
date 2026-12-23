import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import type { ReadAlongRelinkProposal } from '@bookorbit/types'

import { errorMessage } from '@/lib/api-json'
import { acceptRelink, dismissRelink } from '../api/read-along-pairs.api'

/** Answers a proposed move of a read-along pair, with its toast. Resolves true once the server took the answer. */
export function useRelinkDecision() {
  const { t } = useI18n()
  const busyBookId = ref<number | null>(null)

  async function decide(proposal: ReadAlongRelinkProposal, accept: boolean): Promise<boolean> {
    if (busyBookId.value !== null) return false
    busyBookId.value = proposal.audiobookBookId
    try {
      if (accept) {
        await acceptRelink(proposal.audiobookBookId, proposal.toEbookBookId)
        toast.success(t('tools.readAlong.toast.relinked', { title: proposal.toTitle }))
      } else {
        await dismissRelink(proposal.audiobookBookId, proposal.toEbookBookId)
        toast.success(t('tools.readAlong.toast.relinkDismissed'))
      }
      return true
    } catch (reason) {
      toast.error(errorMessage(reason, 'tools.readAlong.errors.relink'))
      return false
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
