import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, reactive, ref } from 'vue'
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
const paletteOpen = ref(false)
const route = reactive({ fullPath: '/' })

vi.mock('vue-router', async (importOriginal) => ({ ...(await importOriginal<typeof import('vue-router')>()), useRoute: () => route }))

vi.mock('@/components/ui/sidebar', () => ({
  useSidebar: () => ({
    isMobile: computed(() => state.isMobile.value),
    openMobile: computed(() => state.openMobile.value),
    setOpenMobile: state.setOpenMobile,
  }),
}))
vi.mock('@/features/command-palette/composables/useCommandPalette', () => ({
  useCommandPalette: () => ({ isOpen: paletteOpen, openPalette: state.openPalette }),
}))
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
    paletteOpen.value = false
    route.fullPath = '/'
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
    const describedBy = wrapper.get('[data-phone-tab="more"]').attributes('aria-describedby')
    expect(describedBy).toBeTruthy()
    expect(document.getElementById(describedBy!)?.textContent).toContain('2')
    wrapper.unmount()
  })

  it('lights a tab only for work waiting on her, never for a library total', () => {
    state.tabs.value = [
      tab('next-up', { label: 'Next up', badge: { value: 12 } }),
      tab('authors', { label: 'Authors', badge: { value: 80, tone: 'default' } }),
      tab('book-dock', { label: 'Book dock', badge: { value: 2, tone: 'accent' } }),
      tab('jobs', { label: 'Jobs', signal: { activity: null, failed: true, attention: false, details: ['1 failed'], description: '1 job failed' } }),
    ]
    const wrapper = mountBar()
    const dot = (id: string) => wrapper.find(`[data-phone-tab="${id}"] [data-phone-tab-dot]`).exists()
    expect(dot('next-up')).toBe(false)
    expect(dot('authors')).toBe(false)
    expect(dot('book-dock')).toBe(true)
    expect(dot('jobs')).toBe(true)
    expect(wrapper.get('[data-phone-tab="next-up"]').attributes('aria-label')).toBe('Next up')
    expect(wrapper.get('[data-phone-tab="authors"]').attributes('aria-label')).toBe('Authors')
    const dockName = wrapper.get('[data-phone-tab="book-dock"]').attributes('aria-label')!
    expect(dockName.startsWith('Book dock, ')).toBe(true)
    expect(dockName).toContain('2')
    const failure = wrapper.get('[data-phone-tab="jobs"]').attributes('aria-describedby')
    expect(failure && document.getElementById(failure)?.textContent).toBe('1 job failed')
    wrapper.unmount()
  })

  it('marks the current tab without colouring its label in the accent', () => {
    const wrapper = mountBar()
    const current = wrapper.get('[data-phone-tab="dashboard"]')
    expect(current.find('[data-phone-tab-indicator]').exists()).toBe(true)
    expect(current.classes()).toContain('text-foreground')
    expect(current.classes()).not.toContain('text-primary')
    expect(wrapper.get('[data-phone-tab="discover"]').find('[data-phone-tab-indicator]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('comes back after a focused field goes away without a focusout', async () => {
    const wrapper = mountBar()
    const field = document.createElement('input')
    document.body.append(field)
    field.focus()
    await wrapper.vm.$nextTick()
    expect(wrapper.find('nav').exists()).toBe(false)
    field.remove()
    route.fullPath = '/books/1'
    await wrapper.vm.$nextTick()
    await wrapper.vm.$nextTick()
    expect(wrapper.find('nav').exists()).toBe(true)
    paletteOpen.value = true
    const search = document.createElement('input')
    document.body.append(search)
    search.focus()
    await wrapper.vm.$nextTick()
    expect(wrapper.find('nav').exists()).toBe(false)
    search.remove()
    paletteOpen.value = false
    await wrapper.vm.$nextTick()
    await wrapper.vm.$nextTick()
    expect(wrapper.find('nav').exists()).toBe(true)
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
    document.documentElement.style.setProperty('--bottom-chrome', '99px')
    const wide = mountBar()
    expect(wide.find('nav').exists()).toBe(false)
    expect(document.documentElement.style.getPropertyValue('--bottom-chrome')).toBe('0px')
    wide.unmount()
  })
})
