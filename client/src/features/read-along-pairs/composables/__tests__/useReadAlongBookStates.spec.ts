import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { computed, defineComponent, h, ref } from 'vue'
import type { ReadAlongBookStatesResponse } from '@bookorbit/types'

const auth = vi.hoisted(() => ({
  user: null as unknown as import('vue').Ref<{ id: number } | null>,
  allowed: null as unknown as import('vue').Ref<boolean>,
}))
const api = vi.hoisted(() => ({ fetch: vi.fn<() => Promise<ReadAlongBookStatesResponse>>() }))

vi.mock('@/features/auth/composables/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: () => auth.allowed.value,
    isDemoRestrictedAccount: computed(() => false),
    userId: computed(() => auth.user.value?.id ?? null),
  }),
}))
const heard = vi.hoisted(() => ({ fileChange: [] as (() => void)[] }))
vi.mock('../../api/read-along-pairs.api', () => ({
  fetchReadAlongBookStates: api.fetch,
  onReadAlongPairWrite: () => undefined,
  onReadAlongFileChange: (listener: () => void) => {
    heard.fileChange.push(listener)
    return () => undefined
  },
}))

import { READ_ALONG_BOOK_STATES_REFRESH_MS, resetReadAlongBookStates, useReadAlongBookStates } from '../useReadAlongBookStates'

function mountStates() {
  let states!: ReturnType<typeof useReadAlongBookStates>
  const wrapper = mount(
    defineComponent({
      setup() {
        states = useReadAlongBookStates()
        return () => h('div')
      },
    }),
  )
  return { wrapper, states: () => states }
}

describe('useReadAlongBookStates', () => {
  beforeEach(() => {
    resetReadAlongBookStates()
    auth.user = ref({ id: 1 })
    auth.allowed = ref(true)
    api.fetch.mockReset()
  })

  it('reads the states again once a read-along file was published or deleted', async () => {
    api.fetch.mockResolvedValueOnce({ states: { 10: 'ready' }, both: [], pairWith: {} })
    const page = mountStates()
    await flushPromises()
    expect(page.states().stateOf(10)).toBe('ready')

    api.fetch.mockResolvedValueOnce({ states: {}, both: [], pairWith: {} })
    for (const listener of heard.fileChange) listener()
    await flushPromises()

    expect(api.fetch).toHaveBeenCalledTimes(2)
    expect(page.states().stateOf(10)).toBeNull()
    page.wrapper.unmount()
  })

  it('never shows one account the states loaded for another signed in before it in the same tab', async () => {
    api.fetch.mockResolvedValueOnce({ states: { 10: 'ready' }, both: [10], pairWith: {} })
    const first = mountStates()
    await flushPromises()
    expect(first.states().stateOf(10)).toBe('ready')
    first.wrapper.unmount()

    auth.user.value = { id: 2 }
    let release!: (value: ReadAlongBookStatesResponse) => void
    api.fetch.mockReturnValueOnce(new Promise((resolve) => (release = resolve)))
    const second = mountStates()
    expect(second.states().stateOf(10)).toBeNull()
    expect(second.states().hasCounterpart(10)).toBe(false)

    release({ states: { 20: 'paired' }, both: [], pairWith: {} })
    await flushPromises()
    expect(second.states().stateOf(10)).toBeNull()
    expect(second.states().stateOf(20)).toBe('paired')
  })

  it('drops an answer that arrives after the account changed', async () => {
    let release!: (value: ReadAlongBookStatesResponse) => void
    api.fetch.mockReturnValueOnce(new Promise((resolve) => (release = resolve)))
    const view = mountStates()
    auth.user.value = { id: 2 }
    release({ states: { 10: 'ready' }, both: [], pairWith: {} })
    await flushPromises()
    expect(view.states().stateOf(10)).toBeNull()
  })

  it('asks again for the new account when it arrives while the old account request is still on its way, even if that one fails', async () => {
    let fail!: (error: Error) => void
    api.fetch.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
    const first = mountStates()
    first.wrapper.unmount()

    auth.user.value = { id: 2 }
    api.fetch.mockResolvedValueOnce({ states: { 20: 'paired' }, both: [], pairWith: {} })
    const second = mountStates()
    fail(new Error('offline'))
    await flushPromises()

    expect(api.fetch).toHaveBeenCalledTimes(2)
    expect(second.states().stateOf(20)).toBe('paired')
  })

  describe('when the read-along right changes after the page opened', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it('starts loading and refreshing once the right is given', async () => {
      vi.useFakeTimers()
      auth.allowed.value = false
      api.fetch.mockResolvedValue({ states: { 10: 'ready' }, both: [], pairWith: {} })
      const view = mountStates()
      await flushPromises()
      expect(api.fetch).not.toHaveBeenCalled()

      auth.allowed.value = true
      await flushPromises()
      expect(api.fetch).toHaveBeenCalledTimes(1)
      expect(view.states().stateOf(10)).toBe('ready')

      await vi.advanceTimersByTimeAsync(READ_ALONG_BOOK_STATES_REFRESH_MS)
      expect(api.fetch).toHaveBeenCalledTimes(2)
    })

    it('stops refreshing once the right is taken away, and after the page closes', async () => {
      vi.useFakeTimers()
      api.fetch.mockResolvedValue({ states: {}, both: [], pairWith: {} })
      const view = mountStates()
      await flushPromises()
      expect(api.fetch).toHaveBeenCalledTimes(1)

      auth.allowed.value = false
      await flushPromises()
      await vi.advanceTimersByTimeAsync(READ_ALONG_BOOK_STATES_REFRESH_MS * 2)
      expect(api.fetch).toHaveBeenCalledTimes(1)

      auth.allowed.value = true
      await flushPromises()
      view.wrapper.unmount()
      const calls = api.fetch.mock.calls.length
      await vi.advanceTimersByTimeAsync(READ_ALONG_BOOK_STATES_REFRESH_MS * 2)
      expect(api.fetch).toHaveBeenCalledTimes(calls)
    })
  })
})
