import { mount } from '@vue/test-utils'
import { ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { installReadAlongMarksMessages } from '@/features/read-along-pairs/i18n'
import BookCardFormatsRow from '../BookCardFormatsRow.vue'

installReadAlongMarksMessages()

vi.mock('@/features/library/composables/useLibraries', () => ({
  useLibraries: () => ({ libraries: ref([{ id: 7, name: 'English' }]) }),
}))

function mountRow(props: InstanceType<typeof BookCardFormatsRow>['$props']) {
  return mount(BookCardFormatsRow, { props })
}

const chips = (wrapper: ReturnType<typeof mountRow>) =>
  wrapper.findAll('[data-testid="card-format-chip"]').map((chip) => [chip.attributes('data-kind'), chip.text()])

describe('BookCardFormatsRow', () => {
  it('shows one solid chip per kind the work owns, book first, with the type written on it', () => {
    const wrapper = mountRow({
      ownKeys: ['m4b'],
      linked: { groupId: 1, memberCount: 2, books: [{ bookId: 2, libraryId: 7, formats: ['epub'], mediaKind: 'ebook' }] },
    })

    expect(chips(wrapper)).toEqual([
      ['ebook', 'EPUB'],
      ['audiobook', 'M4B'],
    ])
    expect(wrapper.html()).not.toContain('dashed')
    expect(wrapper.find('[data-testid="card-read-along"]').exists()).toBe(false)
  })

  it('names every format in the tooltip, and where a linked one lives', () => {
    const wrapper = mountRow({
      ownKeys: ['epub', 'pdf'],
      linked: { groupId: 1, memberCount: 2, books: [{ bookId: 2, libraryId: 7, formats: ['mobi'], mediaKind: 'ebook' }] },
    })

    expect(chips(wrapper)).toEqual([['ebook', 'EPUB+2']])
    const label = wrapper.get('[data-testid="card-badge"]').attributes('aria-label')
    expect(label).toContain('Ebook')
    expect(label).toContain('PDF')
    expect(label).toContain('English')
  })

  it('leads with the read-along icon in the success colour when the pair is built', () => {
    const wrapper = mountRow({ ownKeys: ['epub', 'm4b'], readAlongReady: true })

    const badges = wrapper.findAll('[data-testid="card-badge"]')
    expect(badges[0]!.attributes('aria-label')).toBe('Read-along ready')
    expect(badges[0]!.find('[data-testid="card-read-along"]').classes()).toContain('bg-success')
    expect(badges[0]!.find('svg[data-icon="read-along"]').exists()).toBe(true)
    expect(chips(wrapper)).toEqual([
      ['ebook', 'EPUB'],
      ['audiobook', 'M4B'],
    ])
  })

  it('shows nothing for a format the work lacks', () => {
    expect(chips(mountRow({ ownKeys: ['m4b'] }))).toEqual([['audiobook', 'M4B']])
    expect(mountRow({ ownKeys: [] }).find('[data-testid="card-formats-row"]').exists()).toBe(false)
  })
})
