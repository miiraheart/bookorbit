import { mount } from '@vue/test-utils'
import { effectScope } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import CardBadgeTip from '../CardBadgeTip.vue'
import { useLongPressTip } from '../../composables/useLongPressTip'

describe('CardBadgeTip', () => {
  it('names the badge for screen readers and keeps what it marks', () => {
    const wrapper = mount(CardBadgeTip, { props: { label: 'Read-along ready' }, slots: { default: '<i data-testid="icon" />' } })
    const badge = wrapper.get('[data-testid="card-badge"]')

    expect(badge.attributes('aria-label')).toBe('Read-along ready')
    expect(badge.attributes('role')).toBe('img')
    expect(badge.find('[data-testid="icon"]').exists()).toBe(true)
  })
})

describe('useLongPressTip', () => {
  afterEach(() => vi.useRealTimers())

  function setup() {
    const scope = effectScope()
    const tip = scope.run(() => useLongPressTip())!
    return { tip, scope }
  }

  it('opens on a held finger and hides again on its own', async () => {
    vi.useFakeTimers()
    const { tip, scope } = setup()

    tip.press({ pointerType: 'touch' })
    await vi.advanceTimersByTimeAsync(500)
    expect(tip.open.value).toBe(true)
    await vi.advanceTimersByTimeAsync(2600)
    expect(tip.open.value).toBe(false)
    scope.stop()
  })

  it('leaves a short tap and the mouse alone', async () => {
    vi.useFakeTimers()
    const { tip, scope } = setup()

    tip.press({ pointerType: 'touch' })
    tip.release()
    tip.press({ pointerType: 'mouse' })
    await vi.advanceTimersByTimeAsync(1000)
    expect(tip.open.value).toBe(false)
    scope.stop()
  })
})
