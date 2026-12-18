import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import SeriesCatalogLinkSheet from './SeriesCatalogLinkSheet.vue'

const FormSheetStub = {
  props: ['submitDisabled'],
  emits: ['submit', 'opened'],
  template: `<div><slot /><button data-test="submit" :disabled="submitDisabled" @click="$emit('submit')" /></div>`,
}

const ITEM = {
  seriesId: 7367,
  seriesName: 'The Wheel of Time',
  candidates: [
    { id: '1097', name: 'The Wheel of Time', booksCount: 48 },
    { id: '5', name: 'The Wheel of Time', booksCount: 3 },
  ],
}

function mountSheet() {
  const wrapper = mount(SeriesCatalogLinkSheet, {
    props: { open: true, item: ITEM, busy: false, error: null },
    global: { stubs: { FormSheet: FormSheetStub } },
  })
  wrapper.findComponent(FormSheetStub).vm.$emit('opened')
  return wrapper
}

describe('SeriesCatalogLinkSheet', () => {
  it('offers each Hardcover series with its size, and saves the one picked', async () => {
    const wrapper = mountSheet()
    await wrapper.vm.$nextTick()
    const candidates = wrapper.findAll('[data-testid="series-catalog-candidate"]')
    expect(candidates.map((row) => row.text())).toEqual(['The Wheel of Time48 books', 'The Wheel of Time3 books'])
    expect(wrapper.get('[data-test="submit"]').attributes('disabled')).toBeDefined()

    await candidates[0]!.get('input').setValue(true)
    await wrapper.get('[data-test="submit"]').trigger('click')

    expect(wrapper.emitted('save')).toEqual([['1097']])
  })

  it('saves "not on Hardcover" as no series at all', async () => {
    const wrapper = mountSheet()
    await wrapper.get('[data-testid="series-catalog-not-on-hardcover"] input').setValue(true)
    await wrapper.get('[data-test="submit"]').trigger('click')
    expect(wrapper.emitted('save')).toEqual([[null]])
  })
})
