import { describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'
import { Permission } from '@bookorbit/types'

const person = vi.hoisted(() => ({ showBookRequests: true }))

vi.mock('@/features/auth/composables/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: (name: string) => name === Permission.BookRequestAccess || name === Permission.LibraryGenerateReadAloud,
    isDemoRestrictedAccount: computed(() => false),
  }),
}))
vi.mock('@/features/book-requests/composables/useBookRequestVisibility', () => ({
  useBookRequestVisibility: () => ({ showBookRequests: computed(() => person.showBookRequests) }),
}))

import { useGetCompleteAccess } from '../useGetCompleteAccess'

describe('useGetCompleteAccess', () => {
  it('offers Get complete only to someone who keeps book requests shown', () => {
    person.showBookRequests = true
    expect(useGetCompleteAccess().value).toBe(true)
    person.showBookRequests = false
    expect(useGetCompleteAccess().value).toBe(false)
  })
})
