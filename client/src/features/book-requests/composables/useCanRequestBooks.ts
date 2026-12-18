import { computed } from 'vue'
import { Permission } from '@bookorbit/types'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { useBookRequestVisibility } from './useBookRequestVisibility'

/** Whether request actions are offered: the request right, and book requests not hidden by the person. */
export function useCanRequestBooks() {
  const { hasPermission } = usePermissions()
  const { showBookRequests } = useBookRequestVisibility()
  return computed(() => showBookRequests.value && hasPermission(Permission.BookRequestAccess))
}
