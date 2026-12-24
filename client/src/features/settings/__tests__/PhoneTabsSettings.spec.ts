import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { House } from '@lucide/vue'
import type { PhoneTab } from '@/composables/usePhoneTabs'

const tab = (id: string): PhoneTab => ({ id, label: id, icon: House, to: { name: id }, isActive: false, badge: null, signal: null })
const state = vi.hoisted(() => ({
  setEnabled: vi.fn<(value: boolean) => void>(),
  setTabs: vi.fn<(ids: string[]) => void>(),
  resetTabs: vi.fn<() => void>(),
}))
const enabled = ref(true)
const chosen = ref<string[]>(['dashboard', 'libraries', 'search', 'next-up'])
const all = ['dashboard', 'libraries', 'search', 'next-up', 'discover', 'statistics']

vi.mock('@/composables/usePhoneTabs', () => ({
  usePhoneTabs: () => ({
    enabled: computed(() => enabled.value),
    tabs: computed(() => chosen.value.map(tab)),
    catalogue: computed(() => all.map(tab)),
    setEnabled: state.setEnabled,
    setTabs: state.setTabs,
    resetTabs: state.resetTabs,
  }),
}))

import PhoneTabsSettings from '../PhoneTabsSettings.vue'

describe('phone tabs settings', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    enabled.value = true
    chosen.value = ['dashboard', 'libraries', 'search', 'next-up']
  })

  it('turns the bar off and on', async () => {
    const wrapper = mount(PhoneTabsSettings)
    await wrapper.get('[role="switch"]').trigger('click')
    expect(state.setEnabled).toHaveBeenCalledWith(false)
  })

  it('moves a tab up or down and saves the new order', async () => {
    const wrapper = mount(PhoneTabsSettings)
    await wrapper.get('[data-phone-tab-row="search"] [data-move="up"]').trigger('click')
    expect(state.setTabs).toHaveBeenCalledWith(['dashboard', 'search', 'libraries', 'next-up'])
    expect(wrapper.get('[data-phone-tab-row="dashboard"] [data-move="up"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-phone-tab-row="next-up"] [data-move="down"]').attributes('disabled')).toBeDefined()
  })

  it('swaps a tab for another place, offering only places not already a tab', async () => {
    const wrapper = mount(PhoneTabsSettings)
    const select = wrapper.get('[data-phone-tab-row="next-up"] select')
    expect(select.findAll('option').map((option) => option.attributes('value'))).toEqual(['next-up', 'discover', 'statistics'])
    await select.setValue('discover')
    expect(state.setTabs).toHaveBeenCalledWith(['dashboard', 'libraries', 'search', 'discover'])
  })

  it('keeps focus on the row she moved or swapped', async () => {
    state.setTabs.mockImplementation((ids: string[]) => {
      chosen.value = ids
    })
    const wrapper = mount(PhoneTabsSettings, { attachTo: document.body })
    await wrapper.get('[data-phone-tab-row="search"] [data-move="up"]').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('[data-phone-tab-row="search"] [data-move="up"]').element)
    await wrapper.get('[data-phone-tab-row="search"] [data-move="up"]').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('[data-phone-tab-row="search"] [data-move="down"]').element)
    await wrapper.get('[data-phone-tab-row="next-up"] select').setValue('discover')
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('[data-phone-tab-row="discover"] select').element)
    wrapper.unmount()
  })

  it('goes back to the default tabs', async () => {
    const wrapper = mount(PhoneTabsSettings)
    await wrapper.get('[data-phone-tabs-reset]').trigger('click')
    expect(state.resetTabs).toHaveBeenCalled()
  })

  it('hides the tab list while the bar is off', () => {
    enabled.value = false
    expect(mount(PhoneTabsSettings).find('[data-phone-tab-row]').exists()).toBe(false)
  })
})
