import { describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'
import { Permission } from '@bookorbit/types'

const person = vi.hoisted(() => ({ showBookRequests: true, rights: [] as string[] }))

vi.mock('@/features/auth/composables/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: (name: string) => person.rights.includes(name) }),
}))
vi.mock('@/features/book-requests/composables/useBookRequestVisibility', () => ({
  useBookRequestVisibility: () => ({ showBookRequests: computed(() => person.showBookRequests) }),
}))

import { useCanRequestBooks } from './useCanRequestBooks'

describe('useCanRequestBooks', () => {
  it('offers requests only with the right and while the person keeps book requests shown', () => {
    person.rights = [Permission.BookRequestAccess]
    person.showBookRequests = true
    expect(useCanRequestBooks().value).toBe(true)
    person.showBookRequests = false
    expect(useCanRequestBooks().value).toBe(false)
    person.showBookRequests = true
    person.rights = []
    expect(useCanRequestBooks().value).toBe(false)
  })
})
