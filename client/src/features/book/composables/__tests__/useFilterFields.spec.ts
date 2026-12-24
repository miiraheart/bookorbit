import { describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'
import { Permission } from '@bookorbit/types'

const rights = vi.hoisted(() => ({ granted: [] as string[], demo: false }))

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/features/book/lib/filter-labels', () => ({ fieldLabel: (field: string) => field }))
vi.mock('@/features/book/composables/useActiveCustomFields', () => ({ useActiveCustomFields: () => ({ fields: ref([]) }) }))
vi.mock('@/features/auth/composables/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: (permission: string) => rights.granted.includes(permission),
    isDemoRestrictedAccount: computed(() => rights.demo),
  }),
}))

import { useFilterFields } from '../useFilterFields'

function offered(): string[] {
  return useFilterFields().groups.value.flatMap((group) => group.options.map((option) => option.value))
}

describe('useFilterFields and the read-along right', () => {
  it('offers the read-along state only to someone who may see read-along states', () => {
    rights.granted = [Permission.LibraryGenerateReadAloud]
    rights.demo = false
    expect(offered()).toContain('readAlongState')

    rights.granted = []
    expect(offered()).not.toContain('readAlongState')
    expect(offered()).toContain('mediaKinds')

    rights.granted = [Permission.LibraryGenerateReadAloud]
    rights.demo = true
    expect(offered()).not.toContain('readAlongState')
  })
})
