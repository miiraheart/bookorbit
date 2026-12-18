import { vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { computed, defineComponent, h, ref, type Component } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { provideSidebarContext } from '@/components/ui/sidebar/utils'
import { discoverPageCache } from '../lib/discoverPageCache'

const Passthrough = defineComponent({ template: '<div><slot /></div>' })

/** Menus and sheets drawn in place, so a test sees their content without a portal. */
export const stubs = {
  DropdownMenu: Passthrough,
  DropdownMenuTrigger: Passthrough,
  DropdownMenuContent: Passthrough,
  DropdownMenuSeparator: true,
  DropdownMenuItem: { emits: ['click'], template: '<button type="button" role="menuitem" @click="$emit(\'click\', $event)"><slot /></button>' },
  Sheet: { props: ['open'], emits: ['update:open'], template: '<div data-testid="sheet-stub" :data-open="String(open)"><slot /></div>' },
  SheetTrigger: Passthrough,
  SheetContent: Passthrough,
  SheetHeader: Passthrough,
  SheetTitle: Passthrough,
  SheetDescription: Passthrough,
  Tooltip: Passthrough,
  TooltipTrigger: Passthrough,
  TooltipContent: true,
}

function sidebarContext(setOpenMobile: (value: boolean) => void) {
  return {
    state: computed(() => 'expanded' as const),
    open: ref(true),
    setOpen: vi.fn<(value: boolean) => void>(),
    isMobile: ref(true),
    openMobile: ref(false),
    setOpenMobile,
    toggleSidebar: vi.fn<() => void>(),
    widthPx: ref(256),
    setWidth: vi.fn<(value: number) => void>(),
    minWidthPx: 200,
    maxWidthPx: 400,
  }
}

/**
 * Mounts a Discover view at `path` with the app's Discover routes, optionally inside a phone sidebar. The page
 * cache starts empty; `seed` may fill it before the view mounts.
 */
export async function renderAt(view: Component, path: string, setOpenMobile?: (value: boolean) => void, seed?: () => void) {
  discoverPageCache.clear()
  seed?.()
  const Empty = defineComponent({ render: () => null })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/discover', name: 'discover', component: view },
      { path: '/discover/lists/:id', name: 'discover-list', component: view },
      { path: '/discover/shelves/:id', name: 'discover-shelf', component: view },
      { path: '/books/:bookId', name: 'book-detail', component: Empty },
      { path: '/authors/:id', name: 'author-detail', component: Empty },
      { path: '/requests', name: 'book-requests', component: Empty },
      { path: '/settings/account/discover', name: 'settings-account-discover', component: Empty },
      { path: '/requests/:id', name: 'book-request-detail', component: Empty },
    ],
  })
  await router.push(path)
  await router.isReady()
  const Shell = defineComponent({
    setup() {
      if (setOpenMobile) provideSidebarContext(sidebarContext(setOpenMobile))
      return () => h('div', [h(view)])
    },
  })
  const wrapper = mount(Shell, { global: { plugins: [router], stubs }, attachTo: document.body })
  await flushPromises()
  await new Promise((resolve) => setTimeout(resolve, 150))
  await flushPromises()
  return { wrapper, router }
}
