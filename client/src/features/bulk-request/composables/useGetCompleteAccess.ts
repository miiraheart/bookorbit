import { computed } from 'vue'
import { Permission } from '@bookorbit/types'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { useCanRequestBooks } from '@/features/book-requests/composables/useCanRequestBooks'

/**
 * Whether "Get complete" is offered: it requests, then pairs and builds the read-along, so it needs
 * the request right and the read-along right, the way the server checks each step. Linking needs
 * the right to edit book details too, but the server pairs without a link, so that one only shows
 * as a note on the progress line. Someone who hid book requests is not offered it either.
 */
export function useGetCompleteAccess() {
  const { hasPermission, isDemoRestrictedAccount } = usePermissions()
  const canRequest = useCanRequestBooks()
  return computed(() => canRequest.value && hasPermission(Permission.LibraryGenerateReadAloud) && !isDemoRestrictedAccount.value)
}
