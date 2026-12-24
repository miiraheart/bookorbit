import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { i18n } from '@/i18n'
import ReadAlongAutoBuildToggle from '../components/ReadAlongAutoBuildToggle.vue'

const mocks = vi.hoisted(() => ({ api: vi.fn<(input: string, init?: RequestInit) => Promise<Response>>() }))
vi.mock('@/lib/api', () => ({ api: mocks.api }))
vi.mock('vue-sonner', () => ({ toast: { error: vi.fn<(message: string) => void>() } }))

const t = i18n.global.t

function settings(autoBuildPairs: boolean): Response {
  return new Response(JSON.stringify({ settings: { autoBuildPairs } }), { status: 200 })
}

async function mountToggle() {
  const wrapper = mount(ReadAlongAutoBuildToggle, { global: { plugins: [i18n] } })
  await flushPromises()
  return wrapper
}

describe('ReadAlongAutoBuildToggle', () => {
  beforeEach(() => {
    mocks.api.mockReset()
  })

  it('shows the saved setting once it is read', async () => {
    mocks.api.mockResolvedValueOnce(settings(true))
    const wrapper = await mountToggle()
    const toggle = wrapper.get('[role="switch"]')
    expect(toggle.attributes('aria-checked')).toBe('true')
    expect(toggle.attributes('disabled')).toBeUndefined()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('never offers a switch it could not read, says so and reads it again on Retry', async () => {
    mocks.api.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const wrapper = await mountToggle()

    expect(wrapper.get('[role="switch"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[role="alert"]').text()).toContain(t('bulkRequest.autoBuild.loadFailed'))

    mocks.api.mockResolvedValueOnce(settings(true))
    await wrapper.get('[data-testid="read-along-auto-build-retry"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.get('[role="switch"]').attributes('aria-checked')).toBe('true')
    expect(wrapper.get('[role="switch"]').attributes('disabled')).toBeUndefined()
  })

  it('keeps the switch off limits while Retry is still reading', async () => {
    mocks.api.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const wrapper = await mountToggle()
    let answer!: (value: Response) => void
    mocks.api.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))

    await wrapper.get('[data-testid="read-along-auto-build-retry"]').trigger('click')
    expect(wrapper.get('[role="switch"]').attributes('disabled')).toBeDefined()

    answer(settings(false))
    await flushPromises()
    expect(wrapper.get('[role="switch"]').attributes('disabled')).toBeUndefined()
  })

  it('treats a refused read as unknown too', async () => {
    mocks.api.mockResolvedValueOnce(new Response('{}', { status: 500 }))
    const wrapper = await mountToggle()
    expect(wrapper.get('[role="switch"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
  })
})
