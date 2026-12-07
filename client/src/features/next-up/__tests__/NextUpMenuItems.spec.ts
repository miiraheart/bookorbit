import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const nextUp = vi.hoisted(() => ({
  queued: new Set<number>(),
  ensureLoaded: vi.fn<() => Promise<void>>(),
  add: vi.fn<(selection: { bookIds: number[] }, position: string) => Promise<boolean>>(),
  remove: vi.fn<(bookIds: number[]) => Promise<boolean>>(),
}))

vi.mock('../composables/useNextUp', () => ({
  useNextUp: () => ({
    ensureLoaded: nextUp.ensureLoaded,
    isQueued: (bookId: number) => nextUp.queued.has(bookId),
    add: nextUp.add,
    remove: nextUp.remove,
  }),
}))

import NextUpMenuItems from '../components/NextUpMenuItems.vue'
import NextUpPopoverItems from '../components/NextUpPopoverItems.vue'

const stubs = {
  DropdownMenuItem: { emits: ['click'], template: '<button type="button" role="menuitem" @click="$emit(\'click\', $event)"><slot /></button>' },
}

describe('NextUpMenuItems', () => {
  beforeEach(() => {
    nextUp.queued.clear()
    nextUp.ensureLoaded.mockReset()
    nextUp.add.mockReset()
    nextUp.remove.mockReset()
  })

  it('offers play next and add for a book that is not queued, and loads the queue', async () => {
    const wrapper = mount(NextUpMenuItems, { props: { bookId: 5 }, global: { stubs } })

    expect(nextUp.ensureLoaded).toHaveBeenCalled()
    expect(wrapper.find('[data-testid="book-menu-remove-from-next-up"]').exists()).toBe(false)

    await wrapper.get('[data-testid="book-menu-add-to-next-up"]').trigger('click')
    await wrapper.get('[data-testid="book-menu-play-next"]').trigger('click')

    expect(nextUp.add).toHaveBeenNthCalledWith(1, { bookIds: [5] }, 'end')
    expect(nextUp.add).toHaveBeenNthCalledWith(2, { bookIds: [5] }, 'next')
  })

  it('offers remove instead of add once the book is queued', async () => {
    nextUp.queued.add(5)
    const wrapper = mount(NextUpMenuItems, { props: { bookId: 5 }, global: { stubs } })

    expect(wrapper.find('[data-testid="book-menu-add-to-next-up"]').exists()).toBe(false)
    await wrapper.get('[data-testid="book-menu-remove-from-next-up"]').trigger('click')

    expect(nextUp.remove).toHaveBeenCalledWith([5])
  })

  it('popover items close the menu and act on the book', async () => {
    const wrapper = mount(NextUpPopoverItems, { props: { bookId: 9 } })

    await wrapper.get('[data-testid="detail-play-next"]').trigger('click')

    expect(wrapper.emitted('done')).toHaveLength(1)
    expect(nextUp.add).toHaveBeenCalledWith({ bookIds: [9] }, 'next')
  })
})
