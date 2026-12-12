import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import type { SeriesFormatChip, SeriesTimeline, SeriesVolumeRow } from '@bookorbit/types'
import { i18n } from '@/i18n'
import SeriesTimelinePanel from '../components/SeriesTimelinePanel.vue'

vi.mock('../api/seriesCatalog.api', () => ({
  fetchSeriesTimeline: vi.fn<(seriesId: number, order?: string) => Promise<SeriesTimeline>>(),
  markVolumesRead: vi.fn<(seriesId: number, volumeIds: number[], read: boolean) => Promise<void>>(),
  refreshSeries: vi.fn<(seriesId: number) => Promise<unknown>>(),
}))
vi.mock('@/features/auth/composables/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: (permission: string) => permission === 'book_request_access' }),
}))
vi.mock('@/lib/api', async (original) => ({ ...(await original<typeof import('@/lib/api')>()), api: vi.fn<() => Promise<Response>>(() => Promise.resolve(new Response('', { status: 404 }))) }))
vi.mock('@/features/settings/composables/useAppInfo', () => ({
  useAppInfo: () => ({ ensureAppInfo: () => Promise.resolve(), features: { value: [] } }),
}))

import { fetchSeriesTimeline } from '../api/seriesCatalog.api'

const mockTimeline = vi.mocked(fetchSeriesTimeline)
const Empty = defineComponent({ render: () => null })

function chip(state: SeriesFormatChip['state'], bookId: number | null = null): SeriesFormatChip {
  return { state, bookId, requestId: null, requestStatus: null, releaseDate: state === 'dated' ? '2027-03-12' : null, coveredBy: null }
}

function row(id: number, fields: Partial<SeriesVolumeRow>): SeriesVolumeRow {
  return {
    id,
    position: id,
    label: String(id),
    kind: 'main',
    coversFrom: null,
    coversTo: null,
    title: `Volume ${id}`,
    coverUrl: null,
    releaseDate: null,
    audioReleaseDate: null,
    narrators: [],
    hardcoverBookId: id,
    hardcoverSlug: null,
    isbn13: null,
    source: 'hardcover',
    pinned: false,
    hidden: false,
    read: 'unread',
    readSource: null,
    ebook: chip('out'),
    audiobook: chip('out'),
    readAlong: false,
    bookIds: [],
    watchId: null,
    ...fields,
  }
}

const timeline: SeriesTimeline = {
  seriesId: 5,
  name: 'Red Rising',
  authors: ['Pierce Brown'],
  hardcoverSeriesId: 77,
  hardcoverUrl: 'https://hardcover.app/id/series/77',
  isCompleted: false,
  lastCheckedAt: null,
  totalOverride: null,
  progress: { total: 3, read: 1, ebook: 1, audiobook: 1 },
  nextVolumeId: 2,
  skippedVolumeIds: [],
  siblings: [],
  volumes: [
    row(1, { read: 'read', ebook: chip('owned', 10), audiobook: chip('owned', 11), bookIds: [10, 11], readAlong: true }),
    row(2, {}),
    row(3, { ebook: chip('dated'), audiobook: chip('dated') }),
  ],
  orders: [
    { key: 'series', name: 'series', custom: false },
    { key: 'publication', name: 'publication', custom: false },
  ],
  orderKey: 'series',
  follow: null,
  pendingMatches: 0,
}

function setup() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: Empty },
      { path: '/book/:bookId', name: 'book-detail', component: Empty },
      { path: '/series/:seriesId', name: 'series-detail', component: Empty },
      { path: '/requests', name: 'book-requests', component: Empty },
      { path: '/requests/:id', name: 'book-request-detail', component: Empty },
    ],
  })
  return mount(SeriesTimelinePanel, { props: { seriesId: 5 }, global: { plugins: [i18n, router] }, attachTo: document.body })
}

describe('SeriesTimelinePanel', () => {
  beforeEach(() => {
    mockTimeline.mockReset()
    mockTimeline.mockResolvedValue(timeline)
  })

  it('lists every volume with its read state and one chip per format, the next one marked', async () => {
    const wrapper = setup()
    await flushPromises()
    const rows = wrapper.findAll('[data-testid="series-volume-row"]')
    expect(rows).toHaveLength(3)
    expect(rows[0]!.find('[data-testid="series-chip-ebook"]').text()).toContain(i18n.global.t('seriesCatalog.state.owned'))
    expect(rows[1]!.text()).toContain(i18n.global.t('seriesCatalog.timeline.next'))
    expect(rows[2]!.find('[data-testid="series-chip-audiobook"]').text()).not.toContain(i18n.global.t('seriesCatalog.state.out'))
    expect(wrapper.find('[data-testid="series-timeline-counts"]').text()).toBe(i18n.global.t('seriesCatalog.timeline.counts', { total: 3, read: 1, ebook: 1, audiobook: 1 }))
    wrapper.unmount()
  })

  it('shows only the volumes missing a format when asked', async () => {
    const wrapper = setup()
    await flushPromises()
    await wrapper.find('[data-testid="series-filter-missing"]').setValue(true)
    expect(wrapper.findAll('[data-testid="series-volume-row"]').map((entry) => entry.text())).toEqual([
      expect.stringContaining('Volume 2'),
      expect.stringContaining('Volume 3'),
    ])
    wrapper.unmount()
  })

  it('opens the follow sheet, and hides the fixes and playlist without the rights for them', async () => {
    const wrapper = setup()
    await flushPromises()
    expect(wrapper.find('[data-testid="series-fix"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="series-playlist"]').exists()).toBe(false)
    await wrapper.find('[data-testid="series-follow"]').trigger('click')
    await flushPromises()
    expect(document.body.querySelector('[data-testid="series-follow-dialog"]')).not.toBeNull()
    wrapper.unmount()
  })
})
