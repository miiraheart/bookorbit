import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import type { GoodreadsShelfRow } from '@bookorbit/types'
import { i18n } from '@/i18n'
const bulk = vi.hoisted(() => ({
  create: vi.fn<(action: string, items: unknown[]) => Promise<unknown>>(),
  preview: vi.fn<(action: string, items: unknown[]) => Promise<unknown>>(),
  permissions: { readAlong: true },
}))

vi.mock('@/features/auth/composables/usePermissions', async () => {
  const { computed } = await import('vue')
  return {
    usePermissions: () => ({
      hasPermission: (permission: string) => permission !== 'library_generate_read_aloud' || bulk.permissions.readAlong,
      isDemoRestrictedAccount: computed(() => false),
    }),
  }
})

vi.mock('@/features/bulk-request/api/bulkRequest.api', () => ({
  createBulkRequest: bulk.create,
  previewBulkRequest: bulk.preview,
  fetchBulkRequest: vi.fn<(id: number) => Promise<unknown>>(),
}))
vi.mock('@/features/book-requests/composables/useRequestDestinationDefault', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/book-requests/composables/useRequestDestinationDefault')>()),
  useRequestLanguageDefault: () => ({ load: async () => true, resolveLanguage: () => 'fr' }),
}))

import GoodreadsRemoteMenu from '../GoodreadsRemoteMenu.vue'
import { installGoodreadsMessages } from '../../i18n'

installGoodreadsMessages()
const t = i18n.global.t

const Empty = defineComponent({ render: () => null })

function makeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'goodreads', component: Empty },
      { path: '/requests/:id', name: 'book-request-detail', component: Empty },
    ],
  })
}

function row(overrides: Partial<GoodreadsShelfRow> = {}): GoodreadsShelfRow {
  return {
    key: '62335',
    goodreadsId: '62335',
    title: 'Le Petit Prince',
    authors: ['Antoine de Saint-Exupéry'],
    rating: null,
    isbn13: null,
    coverUrl: null,
    readAt: null,
    shelves: ['to-read'],
    bookIds: [],
    source: 'me',
    firstSeenAt: '2026-11-25T00:00:00.000Z',
    isNew: false,
    request: null,
    requests: {},
    ...overrides,
  }
}

const access = { allowed: true, canManage: false }
const passThrough = { template: '<div><slot /></div>' }

async function mountMenu(props: { row: GoodreadsShelfRow; canRequest?: boolean; readAlongAccess?: { allowed: boolean; canManage: boolean } }) {
  const router = makeRouter()
  await router.push('/')
  const wrapper = mount(GoodreadsRemoteMenu, {
    props: { canRequest: true, variant: 'overlay' as const, ...props },
    global: {
      plugins: [router],
      stubs: {
        DropdownMenu: passThrough,
        DropdownMenuTrigger: passThrough,
        DropdownMenuContent: passThrough,
        DropdownMenuItem: { template: '<div role="menuitem" @click="$emit(\'click\')"><slot /></div>', emits: ['click'] },
        DropdownMenuSeparator: true,
        BulkResultSheet: {
          props: ['batch', 'open'],
          template: '<div data-testid="bulk-result-sheet" :data-open="String(open)" :data-batch="batch?.id" />',
        },
      },
    },
  })
  return { wrapper, router }
}

const has = (wrapper: Awaited<ReturnType<typeof mountMenu>>['wrapper'], id: string) => wrapper.find(`[data-testid="${id}"]`).exists()

beforeEach(() => {
  bulk.preview.mockResolvedValue({ books: 1, formats: ['ebook', 'audiobook'], autoApproved: false, toRequest: 2, joined: 0, onShelf: [] })
})

describe('GoodreadsRemoteMenu', () => {
  it('offers both requests, Goodreads, book info and select for a book never requested', async () => {
    const { wrapper } = await mountMenu({ row: row() })

    expect(wrapper.find('[data-testid="goodreads-menu-request-ebook"]').text()).toContain(t('goodreads.requestEbook'))
    expect(wrapper.find('[data-testid="goodreads-menu-request-audiobook"]').text()).toContain(t('goodreads.requestAudiobook'))
    expect(has(wrapper, 'goodreads-menu-view-ebook')).toBe(false)
    expect(has(wrapper, 'goodreads-menu-view-audiobook')).toBe(false)
    expect(wrapper.find('[data-testid="goodreads-menu-goodreads"]').attributes('href')).toBe('https://www.goodreads.com/book/show/62335')
    expect(has(wrapper, 'goodreads-menu-info')).toBe(true)
    expect(wrapper.find('[data-testid="goodreads-menu-select"]').text()).toContain(t('goodreads.select'))
  })

  it('shows the ebook request instead of requesting it again, and still offers the audiobook', async () => {
    const pending = { id: 42, status: 'pending' as const }
    const { wrapper, router } = await mountMenu({ row: row({ request: pending, requests: { ebook: pending } }) })

    expect(has(wrapper, 'goodreads-menu-request-ebook')).toBe(false)
    expect(has(wrapper, 'goodreads-menu-request-audiobook')).toBe(true)
    expect(wrapper.find('[data-testid="goodreads-menu-view-ebook"]').text()).toContain(t('goodreads.viewEbookRequest'))
    expect(has(wrapper, 'goodreads-menu-view-audiobook')).toBe(false)

    await wrapper.find('[data-testid="goodreads-menu-view-ebook"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/requests/42')
  })

  it('lets a cancelled request be made again while still linking to it', async () => {
    const cancelled = { id: 7, status: 'cancelled' as const }
    const { wrapper } = await mountMenu({ row: row({ request: cancelled, requests: { audiobook: cancelled } }) })

    expect(has(wrapper, 'goodreads-menu-request-audiobook')).toBe(true)
    expect(has(wrapper, 'goodreads-menu-view-audiobook')).toBe(true)
  })

  it('hides Open on Goodreads without a Goodreads id, and the requests without the permission', async () => {
    const { wrapper } = await mountMenu({ row: row({ goodreadsId: null }), canRequest: false })

    expect(has(wrapper, 'goodreads-menu-goodreads')).toBe(false)
    expect(has(wrapper, 'goodreads-menu-request-ebook')).toBe(false)
    expect(has(wrapper, 'goodreads-menu-request-audiobook')).toBe(false)
    expect(has(wrapper, 'goodreads-menu-get-complete')).toBe(false)
    expect(has(wrapper, 'goodreads-menu-info')).toBe(true)
  })

  it('sends Get complete for the book, in the default request language', async () => {
    bulk.create.mockResolvedValue({ id: 3, action: 'complete', items: [] })
    const { wrapper } = await mountMenu({ row: row() })

    expect(wrapper.find('[data-testid="goodreads-menu-get-complete"]').text()).toContain(t('bulkRequest.getComplete.action'))
    await wrapper.find('[data-testid="goodreads-menu-get-complete"]').trigger('click')
    await flushPromises()
    wrapper.findComponent({ name: 'BulkRequestConfirm' }).vm.$emit('confirm')
    await flushPromises()

    expect(bulk.create).toHaveBeenCalledWith('complete', [expect.objectContaining({ key: '62335', title: 'Le Petit Prince', language: 'fr' })])
    const sheet = wrapper.get('[data-testid="bulk-result-sheet"]')
    expect(sheet.attributes('data-open')).toBe('true')
    expect(sheet.attributes('data-batch')).toBe('3')
    wrapper.unmount()
  })

  it('leaves Get complete out for somebody who may request but not make read-alongs', async () => {
    bulk.permissions.readAlong = false
    const { wrapper } = await mountMenu({ row: row() })
    expect(has(wrapper, 'goodreads-menu-request-ebook')).toBe(true)
    expect(has(wrapper, 'goodreads-menu-get-complete')).toBe(false)
    bulk.permissions.readAlong = true
    wrapper.unmount()
  })

  it('offers Download both for read-along only to someone who may fetch books directly', async () => {
    const { wrapper } = await mountMenu({ row: row(), readAlongAccess: access })
    expect(wrapper.find('[data-testid="goodreads-menu-read-along"]').text()).toContain(t('goodreads.readAlongStart'))
    await wrapper.find('[data-testid="goodreads-menu-read-along"]').trigger('click')
    expect(wrapper.emitted('readAlong')).toHaveLength(1)

    const { wrapper: plain } = await mountMenu({ row: row() })
    expect(has(plain, 'goodreads-menu-read-along')).toBe(false)
  })

  it('offers Pick releases when both self-serve requests wait for a pick, and nothing once they download', async () => {
    const waiting = { id: 30, status: 'approved' as const, selfServe: true }
    const { wrapper } = await mountMenu({ row: row({ requests: { ebook: waiting, audiobook: { ...waiting, id: 31 } } }), readAlongAccess: access })
    expect(wrapper.find('[data-testid="goodreads-menu-read-along"]').text()).toContain(t('goodreads.readAlongResume'))

    const moving = { ebook: { ...waiting, status: 'downloading' as const }, audiobook: { ...waiting, id: 31, status: 'downloading' as const } }
    const { wrapper: busy } = await mountMenu({ row: row({ requests: moving }), readAlongAccess: access })
    expect(has(busy, 'goodreads-menu-read-along')).toBe(false)
  })

  it('emits the request with its media kind, and info and select', async () => {
    const { wrapper } = await mountMenu({ row: row() })

    await wrapper.find('[data-testid="goodreads-menu-request-audiobook"]').trigger('click')
    await wrapper.find('[data-testid="goodreads-menu-request-ebook"]').trigger('click')
    await wrapper.find('[data-testid="goodreads-menu-info"]').trigger('click')
    await wrapper.find('[data-testid="goodreads-menu-select"]').trigger('click')

    expect(wrapper.emitted('request')).toEqual([['audiobook'], ['ebook']])
    expect(wrapper.emitted('info')).toHaveLength(1)
    expect(wrapper.emitted('toggle')).toHaveLength(1)
  })

  it('keeps its menu off the screen edge, like the other menus', async () => {
    const router = makeRouter()
    await router.push('/')
    const wrapper = mount(GoodreadsRemoteMenu, {
      props: { row: row(), canRequest: true, variant: 'label' as const, plain: true },
      global: {
        plugins: [router],
        stubs: {
          DropdownMenu: passThrough,
          DropdownMenuTrigger: passThrough,
          DropdownMenuContent: {
            props: ['align', 'collisionPadding'],
            template: '<div data-testid="menu-content" :data-align="align" :data-padding="collisionPadding"><slot /></div>',
          },
          DropdownMenuItem: { template: '<div role="menuitem"><slot /></div>' },
          DropdownMenuSeparator: true,
        },
      },
    })

    const content = wrapper.get('[data-testid="menu-content"]')
    expect(content.attributes('data-align')).toBe('end')
    expect(content.attributes('data-padding')).toBe('8')
  })

  it('ends with the items the page passes in, after its own', async () => {
    const router = makeRouter()
    await router.push('/')
    const wrapper = mount(GoodreadsRemoteMenu, {
      props: { row: row(), canRequest: true, variant: 'label' as const, plain: true },
      slots: { default: '<div data-testid="extra-item">Add to Next Up</div>' },
      global: {
        plugins: [router],
        stubs: {
          DropdownMenu: passThrough,
          DropdownMenuTrigger: passThrough,
          DropdownMenuContent: passThrough,
          DropdownMenuItem: { template: '<div role="menuitem"><slot /></div>' },
          DropdownMenuSeparator: true,
        },
      },
    })

    const items = wrapper.findAll('[data-testid]').map((node) => node.attributes('data-testid'))
    expect(items.at(-1)).toBe('extra-item')
    expect(items).toContain('goodreads-menu-info')
  })
})
