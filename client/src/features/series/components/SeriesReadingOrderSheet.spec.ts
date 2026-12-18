import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import SeriesReadingOrderSheet from './SeriesReadingOrderSheet.vue'

const FormSheetStub = {
  props: ['submitDisabled'],
  emits: ['submit', 'opened'],
  template: `<div><slot /><button data-test="submit" :disabled="submitDisabled" @click="$emit('submit')" /></div>`,
}

function mountSheet(
  current: { choice: 'series' | 'first' | 'after'; after: string | null },
  moves: { position: string; readAfter: string | null }[] = [],
) {
  const wrapper = mount(SeriesReadingOrderSheet, {
    props: { open: true, bookTitle: 'New Spring', position: '0', current, moves, busy: false, error: null },
    global: { stubs: { FormSheet: FormSheetStub } },
  })
  wrapper.findComponent(FormSheetStub).vm.$emit('opened')
  return wrapper
}

describe('SeriesReadingOrderSheet', () => {
  it('starts from the book’s current place and saves a new one', async () => {
    const wrapper = mountSheet({ choice: 'series', after: null })
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-test="submit"]').attributes('disabled')).toBeDefined()

    await wrapper.get('[data-testid="series-reading-order-choice"]').setValue('after')
    await wrapper.get('[data-testid="series-reading-order-after"]').setValue('10')
    await wrapper.get('[data-test="submit"]').trigger('click')

    expect(wrapper.emitted('save')).toEqual([['after', '10']])
  })

  it('will not save a book after a number that is not a position, or after itself', async () => {
    const wrapper = mountSheet({ choice: 'series', after: null })
    await wrapper.get('[data-testid="series-reading-order-choice"]').setValue('after')

    for (const value of ['1-2', 'ten', '0', '00']) {
      await wrapper.get('[data-testid="series-reading-order-after"]').setValue(value)
      expect(wrapper.get('[data-test="submit"]').attributes('disabled')).toBeDefined()
    }
  })
})

describe('SeriesReadingOrderSheet with books already moved', () => {
  it('says why a move that would make a loop cannot be saved', async () => {
    const wrapper = mountSheet({ choice: 'series', after: null }, [{ position: '0.5', readAfter: '0' }])
    await wrapper.get('[data-testid="series-reading-order-choice"]').setValue('after')
    await wrapper.get('[data-testid="series-reading-order-after"]').setValue('0.5')

    expect(wrapper.get('[data-test="submit"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-testid="series-reading-order-loop"]').exists()).toBe(true)
  })
})
