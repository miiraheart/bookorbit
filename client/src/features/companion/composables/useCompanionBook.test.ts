import { flushPromises } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import type { CompanionBookOverview } from '@bookorbit/types'
import type * as CompanionApi from '../api/companion.api'

vi.mock('vue-sonner', () => ({ toast: { error: vi.fn<(message: string) => void>(), success: vi.fn<(message: string) => void>() } }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('../i18n', () => ({ COMPANION_MESSAGE_ROOT: 'companion', installCompanionMessages: vi.fn<() => void>(), hasTieWording: () => false }))
vi.mock('../api/companion.api', () => ({
  getCompanionOverview: vi.fn<typeof CompanionApi.getCompanionOverview>(),
  setCompanionPosition: vi.fn<typeof CompanionApi.setCompanionPosition>(),
}))

import { getCompanionOverview, setCompanionPosition } from '../api/companion.api'
import { useCompanionBook } from './useCompanionBook'

const whole = { bookId: 7, cut: { kind: 'whole', reason: 'marked-read' }, summaries: [{ s: 9, text: 'late' }] } as unknown as CompanionBookOverview

describe('useCompanionBook', () => {
  it('drops the shown cut when she moves her place and the reload fails', async () => {
    vi.mocked(getCompanionOverview).mockResolvedValueOnce(whole).mockRejectedValueOnce(new Error('down'))
    vi.mocked(setCompanionPosition).mockResolvedValue({ bookId: 7 } as unknown as Awaited<ReturnType<typeof setCompanionPosition>>)
    const book = useCompanionBook(7)
    await flushPromises()
    expect(book.overview.value).toEqual(whole)
    await book.setPosition({ mode: 'section', s: 3 })
    expect(book.overview.value).toBeNull()
    expect(book.failed.value).toBe(true)
  })
})
