import { computed } from 'vue'
import { Permission } from '@bookorbit/types'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { useBookRequestSummary } from './useBookRequestSummary'

/** Requests waiting on the viewer: every active one for a manager, otherwise their own. */
export function useOutstandingRequestTotal() {
  const { hasPermission } = usePermissions()
  const { summary } = useBookRequestSummary()
  return computed(() => (hasPermission(Permission.ManageBookRequests) ? (summary.value?.active ?? 0) : (summary.value?.mine ?? 0)))
}
