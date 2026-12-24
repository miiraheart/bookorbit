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
  offset: 0,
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

  it('lets a person number a book whose series name holds a number, such as Mob Psycho 100', async () => {
    const attachTo = document.createElement('div')
    document.body.appendChild(attachTo)
    mount(SeriesNumberingSheet, { attachTo, props: { open: true, seriesId: 7367, seriesName: 'Mob Psycho 100' } })
    await flushPromises()

    const input = rows()[2]!.querySelector<HTMLInputElement>('input[type="text"]')!
    input.value = '3'
    input.dispatchEvent(new Event('input'))
    await flushPromises()

    const box = rows()[2]!.querySelector<HTMLInputElement>('input[type="checkbox"]')!
    expect([box.disabled, box.checked]).toEqual([false, true])
  })

  it('says so when no book is left to number', async () => {
    apiMock.mockImplementation(() => Promise.resolve(json({ ...LIST, total: 0, items: [] })))
    const attachTo = document.createElement('div')
    document.body.appendChild(attachTo)
    mount(SeriesNumberingSheet, { attachTo, props: { open: true, seriesId: 7367, seriesName: 'The Wheel of Time' } })
    await flushPromises()

    expect(rows()).toHaveLength(0)
    expect(document.body.textContent).toContain('No book to number here')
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

describe('SeriesNumberingSheet with more books than one page', () => {
  const page = (offset: number): SeriesUnnumberedBooks => ({
    seriesId: 7367,
    total: 250,
    offset,
    items: [{ bookId: 3000 + offset, title: `Book at ${offset}`, singleVolumeName: false, suggestions: [] }],
  })

  beforeEach(() => {
    apiMock.mockReset()
    apiMock.mockImplementation((url: string) => Promise.resolve(json(page(url.includes('offset=200') ? 200 : 0))))
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('reaches the books after the first page, so books left unnumbered there do not hide the rest', async () => {
    const attachTo = document.createElement('div')
    document.body.appendChild(attachTo)
    mount(SeriesNumberingSheet, { attachTo, props: { open: true, seriesId: 7367, seriesName: 'The Wheel of Time' } })
    await flushPromises()

    document.querySelector<HTMLButtonElement>('[data-testid="series-numbering-next"]')!.click()
    await flushPromises()

    expect(apiMock).toHaveBeenLastCalledWith('/api/v1/series/7367/unnumbered?offset=200')
    expect(rows()[0]!.textContent).toContain('Book at 200')
  })

  it('will not leave a page holding positions typed by hand', async () => {
    const attachTo = document.createElement('div')
    document.body.appendChild(attachTo)
    mount(SeriesNumberingSheet, { attachTo, props: { open: true, seriesId: 7367, seriesName: 'The Wheel of Time' } })
    await flushPromises()

    const input = rows()[0]!.querySelector<HTMLInputElement>('input[type="text"]')!
    input.value = '4'
    input.dispatchEvent(new Event('input'))
    await flushPromises()

    expect(document.querySelector<HTMLButtonElement>('[data-testid="series-numbering-next"]')!.disabled).toBe(true)
  })

  it('keeps the newest load when an older one finishes last', async () => {
    let finishFirst!: (response: Response) => void
    apiMock
      .mockReset()
      .mockImplementationOnce(() => new Promise<Response>((resolve) => (finishFirst = resolve)))
      .mockImplementation(() => Promise.resolve(json(page(200))))
    const attachTo = document.createElement('div')
    document.body.appendChild(attachTo)
    const wrapper = mount(SeriesNumberingSheet, { attachTo, props: { open: true, seriesId: 7367, seriesName: 'The Wheel of Time' } })
    await flushPromises()

    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    await flushPromises()
    finishFirst(json(page(0)))
    await flushPromises()

    expect(rows()[0]!.textContent).toContain('Book at 200')
  })
})
