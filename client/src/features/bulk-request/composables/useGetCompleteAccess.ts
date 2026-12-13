import { computed } from 'vue'
import { Permission } from '@bookorbit/types'
import { usePermissions } from '@/features/auth/composables/usePermissions'

/**
 * Whether "Get complete" is offered: it requests, then pairs and builds the read-along, so it needs
 * the request right and the read-along right, the way the server checks each step. Linking needs
 * the right to edit book details too, but the server pairs without a link, so that one only shows
 * as a note on the progress line.
 */
export function useGetCompleteAccess() {
  const { hasPermission, isDemoRestrictedAccount } = usePermissions()
  return computed(
    () => hasPermission(Permission.BookRequestAccess) && hasPermission(Permission.LibraryGenerateReadAloud) && !isDemoRestrictedAccount.value,
  )
}
