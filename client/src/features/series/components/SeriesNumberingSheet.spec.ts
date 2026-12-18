import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SeriesUnnumberedBooks } from '@bookorbit/types'
import SeriesNumberingSheet from './SeriesNumberingSheet.vue'

const apiMock = vi.hoisted(() => vi.fn<(input: string, init?: RequestInit) => Promise<Response>>())
vi.mock('@/lib/api', () => ({ api: apiMock }))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn<(message: string) => void>(), warning: vi.fn<(message: string) => void>() } }))

const LIST: SeriesUnnumberedBooks = {
  seriesId: 7367,
  total: 3,
  items: [
    {
      bookId: 2172,
      title: 'The Wheel of Time Book 7 - A Crown of Swords',
      singleVolumeName: false,
      suggestions: [{ value: '7', sources: ['title', 'folder'], evidence: 'Book 7' }],
    },
    { bookId: 2174, title: 'The Wheel of Time - A Fire Within the Ways', singleVolumeName: false, suggestions: [] },
    { bookId: 2175, title: 'Dark Age', singleVolumeName: true, suggestions: [] },
  ],
}

function json(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200 })
}

function rows() {
  return [...document.querySelectorAll<HTMLElement>('[data-testid="series-numbering-row"]')]
}

describe('SeriesNumberingSheet', () => {
  beforeEach(() => {
    apiMock.mockReset()
    apiMock.mockImplementation((_url: string, init?: RequestInit) =>
      Promise.resolve(init?.method === 'PATCH' ? json({ updated: [2172], conflicts: [], locked: [], failed: [] }) : json(LIST)),
    )
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('lists the books with no position, ticks only the sure ones and saves what is ticked', async () => {
    const attachTo = document.createElement('div')
    document.body.appendChild(attachTo)
    const wrapper = mount(SeriesNumberingSheet, { attachTo, props: { open: true, seriesId: 7367, seriesName: 'The Wheel of Time' } })
    await flushPromises()

    expect(apiMock).toHaveBeenCalledWith('/api/v1/series/7367/unnumbered')
    expect(rows()).toHaveLength(3)
    const boxes = rows().map((row) => row.querySelector<HTMLInputElement>('input[type="checkbox"]')!)
    expect(boxes.map((box) => box.checked)).toEqual([true, false, false])
    expect(boxes[2]!.disabled).toBe(true)
    expect(rows()[2]!.textContent).toContain('looks like one book')

    document.querySelector<HTMLButtonElement>('[data-testid="series-numbering-save"]')!.click()
    await flushPromises()

    const patch = apiMock.mock.calls.find(([, init]) => init?.method === 'PATCH')
    expect(patch?.[0]).toBe('/api/v1/series/7367/members/index')
    expect(JSON.parse(patch?.[1]?.body as string)).toEqual({ items: [{ bookId: 2172, seriesIndex: '7' }] })
    expect(wrapper.emitted('saved')).toHaveLength(1)
    expect(wrapper.emitted('update:open')).toEqual([[false]])
  })

  it('ticks a book once a valid position is typed for it', async () => {
    const attachTo = document.createElement('div')
    document.body.appendChild(attachTo)
    mount(SeriesNumberingSheet, { attachTo, props: { open: true, seriesId: 7367, seriesName: 'The Wheel of Time' } })
    await flushPromises()

    const input = rows()[1]!.querySelector<HTMLInputElement>('input[type="text"]')!
    input.value = '14.5'
    input.dispatchEvent(new Event('input'))
    await flushPromises()

    expect(rows()[1]!.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(true)
  })
})
