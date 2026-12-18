import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BookRequestProgressEvent, JobListItem } from '@bookorbit/types'

const api = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>()
vi.mock('@/lib/api', () => ({ api: (...args: [string, RequestInit?]) => api(...args) }))
vi.mock('@/features/auth/composables/usePermissions', () => ({ usePermissions: () => ({ hasPermission: () => true }) }))
vi.mock('@/features/jobs/lib/jobs-socket', () => ({ listenToJobs: () => () => undefined }))
const progress = vi.hoisted(() => ({ byRequest: null as null | { value: Record<number, BookRequestProgressEvent> } }))
vi.mock('@/features/book-requests/composables/useBookRequestProgress', () => ({
  useBookRequestProgress: () => ({ progressByRequest: progress.byRequest }),
}))

import ActivityOrb from '../components/ActivityOrb.vue'

progress.byRequest = ref<Record<number, BookRequestProgressEvent>>({})

const passthrough = defineComponent({
  setup:
    (_, { slots }) =>
    () =>
      h('div', slots.default?.()),
})
const STUBS = { RouterLink: RouterLinkStub, Popover: passthrough, PopoverTrigger: passthrough, PopoverContent: passthrough }

function download(): JobListItem {
  return {
    id: 'request-download:11',
    type: 'request-download',
    kind: 'ebook',
    shape: 'job',
    status: 'running',
    reason: null,
    phase: 'downloading',
    done: null,
    total: null,
    percent: 42,
    position: null,
    subject: { label: 'Dune', byline: null, url: '/requests/5', image: null },
    requester: { id: 1, name: 'Mira' },
    cost: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    startedAt: '2026-12-01T00:00:00.000Z',
    pausedAt: null,
    finishedAt: null,
    actions: [],
    actionNote: null,
    extra: null,
  }
}

function serve(items: JobListItem[], failed: JobListItem[] = [], discoverRunning = false) {
  api.mockImplementation((input: string, init?: RequestInit) => {
    const path = String(input)
    if (init?.method === 'POST') posts.push({ path, body: JSON.parse(String(init.body)) })
    const body = path.includes('view=failed')
      ? { items: failed, next: null }
      : path.startsWith('/api/v1/jobs?')
        ? { items, next: null }
        : path.includes('discover/refresh')
          ? { running: discoverRunning, startedAt: null, finishedAt: null, requests: 0, feedsOk: 2, feedsFailed: 0, stopReason: null }
          : { results: [] }
    return Promise.resolve({ ok: true, json: () => Promise.resolve(body) } as Response)
  })
}

const posts: { path: string; body: unknown }[] = []
const HOUR = 60 * 60 * 1000
function failure(id: string, hoursAgo: number, dismissable = true): JobListItem {
  const at = new Date(Date.now() - hoursAgo * HOUR).toISOString()
  return { ...download(), id, status: 'failed', percent: null, finishedAt: at, actions: dismissable ? ['dismiss'] : [] }
}

beforeEach(() => {
  progress.byRequest!.value = {}
  api.mockReset()
  posts.length = 0
})

describe('ActivityOrb', () => {
  it('stays out of the way while nothing runs', async () => {
    serve([])
    const wrapper = mount(ActivityOrb, { global: { stubs: STUBS } })
    await flushPromises()
    expect(wrapper.find('[data-testid="activity-orb"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('lists a complete from its job row, with each half downloading live, and hides the download row of its request', async () => {
    const complete: JobListItem = {
      ...download(),
      id: 'book-complete:3',
      type: 'book-complete',
      kind: null,
      phase: null,
      percent: null,
      subject: { label: 'Dune', byline: null, url: '/requests/11', image: null },
      extra: { ebookRequestId: 5 },
    }
    progress.byRequest!.value = {
      5: { requestId: 5, downloadId: 4, status: 'downloading', progressPercent: 42, downloadedBytes: 10, totalBytes: 100 },
    }
    serve([download(), complete])
    const wrapper = mount(ActivityOrb, { global: { stubs: STUBS } })
    await flushPromises()
    await wrapper.get('[data-testid="activity-orb"]').trigger('click')
    await flushPromises()

    const rows = wrapper.findAll('[data-testid="activity-row"]')
    expect(rows.map((row) => row.attributes('data-entry-id'))).toEqual(['book-complete:3'])
    expect(rows[0]!.get('[data-testid="activity-complete-half"]').text()).toBe('Ebook: Downloading 42%')
    expect(api.mock.calls.some(([path]) => String(path).includes('book-completions'))).toBe(false)
    wrapper.unmount()
  })

  it('names where a download came from and which client holds it', async () => {
    serve([{ ...download(), extra: { route: { source: 'C411', delivery: 'torrent', client: 'qBittorrent' } } }])
    const wrapper = mount(ActivityOrb, { global: { stubs: STUBS } })
    await flushPromises()
    await wrapper.get('[data-testid="activity-orb"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="activity-route"]').text()).toBe('C411 · Torrent · qBittorrent')
    wrapper.unmount()
  })

  it('counts what runs and lists each job with its progress', async () => {
    serve([download()], [], true)
    const wrapper = mount(ActivityOrb, { global: { stubs: STUBS } })
    await flushPromises()
    expect(wrapper.get('[data-testid="activity-orb-badge"]').text()).toBe('2')
    const rows = wrapper.findAll('[data-testid="activity-row"]')
    expect(rows.map((row) => row.attributes('data-entry-id'))).toEqual(['discover', 'request-download:11'])
    expect(rows[0]!.text()).toContain('Filling Discover')
    expect(rows[1]!.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('42')
    wrapper.unmount()
  })

  it('stays quiet about old failures and turns red only for one from the last day', async () => {
    serve([], [failure('request-download:1', 72), failure('request-download:2', 50)])
    const quiet = mount(ActivityOrb, { global: { stubs: STUBS } })
    await flushPromises()
    expect(quiet.find('[data-testid="activity-orb"]').exists()).toBe(false)
    quiet.unmount()

    serve([], [failure('request-download:3', 2)])
    const red = mount(ActivityOrb, { global: { stubs: STUBS } })
    await flushPromises()
    expect(red.get('[data-testid="activity-orb"] button').classes()).toContain('text-destructive')
    expect(red.get('[data-testid="activity-recent-failed"]').text()).toContain('1 job failed in the last day')
    red.unmount()
  })

  it('counts older failures in the popup and dismisses them through the jobs route', async () => {
    serve([download()], [failure('read-along:a', 30), failure('request-download:9', 40, false)])
    const wrapper = mount(ActivityOrb, { global: { stubs: STUBS } })
    await flushPromises()
    expect(wrapper.get('[data-testid="activity-older-failed"]').text()).toContain('2 older failures')
    await wrapper.get('[data-testid="activity-dismiss-all"]').trigger('click')
    await flushPromises()
    expect(posts).toEqual([{ path: '/api/v1/jobs/actions', body: { action: 'dismiss', ids: ['read-along:a'] } }])
    wrapper.unmount()
  })
})
