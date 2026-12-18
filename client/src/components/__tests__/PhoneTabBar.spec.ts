import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'
import { mount, RouterLinkStub } from '@vue/test-utils'
import { BookOpen, Compass, House } from '@lucide/vue'
import type { PhoneTab } from '@/composables/usePhoneTabs'

const state = vi.hoisted(() => ({
  isMobile: { value: true },
  openMobile: { value: false },
  setOpenMobile: vi.fn<(value: boolean) => void>(),
  openPalette: vi.fn<() => void>(),
  enabled: { value: true },
  tabs: { value: [] as PhoneTab[] },
}))

vi.mock('@/components/ui/sidebar', () => ({
  useSidebar: () => ({
    isMobile: computed(() => state.isMobile.value),
    openMobile: computed(() => state.openMobile.value),
    setOpenMobile: state.setOpenMobile,
  }),
}))
vi.mock('@/features/command-palette/composables/useCommandPalette', () => ({ useCommandPalette: () => ({ openPalette: state.openPalette }) }))
vi.mock('@/composables/usePhoneTabs', () => ({
  usePhoneTabs: () => ({ enabled: computed(() => state.enabled.value), tabs: computed(() => state.tabs.value) }),
}))
vi.mock('@/features/jobs/composables/useJobsSummary', () => ({
  useJobsNeedsYou: () => ref(2),
  useJobsSummary: () => ({ summary: ref({ needsYou: 2, failed: 0, running: 0 }) }),
}))

import PhoneTabBar from '../PhoneTabBar.vue'

const tab = (id: string, extra: Partial<PhoneTab> = {}): PhoneTab => ({
  id,
  label: id,
  icon: House,
  to: { name: id },
  isActive: false,
  badge: null,
  signal: null,
  ...extra,
})

function mountBar() {
  return mount(PhoneTabBar, { global: { stubs: { RouterLink: RouterLinkStub } }, attachTo: document.body })
}

describe('phone tab bar', () => {
  beforeEach(() => {
    state.isMobile.value = true
    state.enabled.value = true
    state.tabs.value = [
      tab('dashboard', { label: 'Home', isActive: true }),
      tab('discover', { label: 'Discover', icon: Compass, badge: { value: 3, tone: 'accent', label: '3 new' } }),
      tab('search', { label: 'Search', to: null }),
      tab('next-up', { label: 'Next up', icon: BookOpen }),
    ]
    vi.clearAllMocks()
  })
  afterEach(() => {
    document.body.innerHTML = ''
    document.documentElement.style.removeProperty('--bottom-chrome')
  })

  it('shows her four tabs and More, with the current page marked', () => {
    const wrapper = mountBar()
    const nav = wrapper.get('nav')
    expect(nav.attributes('aria-label')).toBeTruthy()
    const items = nav.findAll('[data-phone-tab]')
    expect(items.map((item) => item.attributes('data-phone-tab'))).toEqual(['dashboard', 'discover', 'search', 'next-up', 'more'])
    expect(items[0]!.attributes('aria-current')).toBe('page')
    expect(items[1]!.attributes('aria-current')).toBeUndefined()
    wrapper.unmount()
  })

  it('opens search and the drawer from its buttons, and says More opens a dialog', async () => {
    const wrapper = mountBar()
    await wrapper.get('[data-phone-tab="search"]').trigger('click')
    expect(state.openPalette).toHaveBeenCalled()
    const more = wrapper.get('[data-phone-tab="more"]')
    expect(more.attributes('aria-haspopup')).toBe('dialog')
    expect(more.attributes('aria-expanded')).toBe('false')
    await more.trigger('click')
    expect(state.setOpenMobile).toHaveBeenCalledWith(true)
    wrapper.unmount()
  })

  it('names a tab with its count of work waiting, and marks More when jobs need her', () => {
    const wrapper = mountBar()
    expect(wrapper.get('[data-phone-tab="discover"]').attributes('aria-label')).toContain('3 new')
    expect(wrapper.get('[data-phone-tab="more"]').attributes('aria-describedby')).toBeTruthy()
    wrapper.unmount()
  })

  it('leaves room for itself at the bottom while shown, and none when off, on a wide screen or while typing', async () => {
    const wrapper = mountBar()
    expect(document.documentElement.style.getPropertyValue('--bottom-chrome')).not.toBe('0px')
    const field = document.createElement('input')
    document.body.append(field)
    field.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(wrapper.find('nav').exists()).toBe(false)
    expect(document.documentElement.style.getPropertyValue('--bottom-chrome')).toBe('0px')
    field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(wrapper.find('nav').exists()).toBe(true)
    state.enabled.value = false
    wrapper.unmount()
    const off = mountBar()
    expect(off.find('nav').exists()).toBe(false)
    expect(document.documentElement.style.getPropertyValue('--bottom-chrome')).toBe('0px')
    off.unmount()
    state.enabled.value = true
    state.isMobile.value = false
    const wide = mountBar()
    expect(wide.find('nav').exists()).toBe(false)
    wide.unmount()
  })
})
