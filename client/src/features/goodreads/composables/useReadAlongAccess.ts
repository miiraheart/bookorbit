import { computed } from 'vue'
import { Permission } from '@bookorbit/types'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { useCanRequestBooks } from '@/features/book-requests/composables/useCanRequestBooks'

export interface ReadAlongAccess {
  /** "Download both" files self-serve requests, so it needs the right to fetch books directly. */
  allowed: boolean
  /** A moderator may also send releases for requests that are not self-serve. */
  canManage: boolean
}

export function useReadAlongAccess() {
  const { hasPermission, isDemoRestrictedAccount } = usePermissions()
  const canRequest = useCanRequestBooks()
  return computed<ReadAlongAccess>(() => ({
    allowed: canRequest.value && hasPermission(Permission.BookRequestSelfFulfill) && !isDemoRestrictedAccount.value,
    canManage: hasPermission(Permission.ManageBookRequests),
  }))
}
