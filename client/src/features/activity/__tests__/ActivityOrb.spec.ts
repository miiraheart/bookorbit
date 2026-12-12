import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { JobListItem } from '@bookorbit/types'

const api = vi.fn<(input: string) => Promise<Response>>()
vi.mock('@/lib/api', () => ({ api: (...args: [string]) => api(...args) }))
vi.mock('@/features/auth/composables/usePermissions', () => ({ usePermissions: () => ({ hasPermission: () => true }) }))
vi.mock('@/features/jobs/lib/jobs-socket', () => ({ listenToJobs: () => () => undefined }))
vi.mock('@/features/jobs/composables/useJobsSummary', () => ({ useJobsSummary: () => ({ summary: ref({ failed: 0 }) }) }))

import ActivityOrb from '../components/ActivityOrb.vue'

const passthrough = defineComponent({ setup: (_, { slots }) => () => h('div', slots.default?.()) })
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

function serve(items: JobListItem[], discoverRunning = false) {
  api.mockImplementation((input: string) => {
    const path = String(input)
    const body = path.startsWith('/api/v1/jobs')
      ? { items, next: null }
      : path.includes('book-completions')
        ? []
        : { running: discoverRunning, startedAt: null, finishedAt: null, requests: 0, feedsOk: 2, feedsFailed: 0, stopReason: null }
    return Promise.resolve({ ok: true, json: () => Promise.resolve(body) } as Response)
  })
}

beforeEach(() => api.mockReset())

describe('ActivityOrb', () => {
  it('stays out of the way while nothing runs', async () => {
    serve([])
    const wrapper = mount(ActivityOrb, { global: { stubs: STUBS } })
    await flushPromises()
    expect(wrapper.find('[data-testid="activity-orb"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('counts what runs and lists each job with its progress', async () => {
    serve([download()], true)
    const wrapper = mount(ActivityOrb, { global: { stubs: STUBS } })
    await flushPromises()
    expect(wrapper.get('[data-testid="activity-orb-badge"]').text()).toBe('2')
    const rows = wrapper.findAll('[data-testid="activity-row"]')
    expect(rows.map((row) => row.attributes('data-entry-id'))).toEqual(['discover', 'request-download:11'])
    expect(rows[0]!.text()).toContain('Filling Discover')
    expect(rows[1]!.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('42')
    wrapper.unmount()
  })
})
