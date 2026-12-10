import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { activateI18nLocale, i18n } from '@/i18n'
import type { PushSupport } from '../lib/push-device'
import type { EnablePushOutcome, TestPushOutcome } from '../composables/usePushNotifications'

import PushNotificationToggle from './PushNotificationToggle.vue'

const state = vi.hoisted(() => ({
  enable: vi.fn<() => Promise<EnablePushOutcome>>(),
  disable: vi.fn<() => Promise<boolean>>(),
  sendTest: vi.fn<(text: { title?: string; body?: string }) => Promise<TestPushOutcome>>(),
  refresh: vi.fn<() => Promise<void>>(),
  support: 'supported' as PushSupport,
  permission: 'default' as NotificationPermission,
  enabled: false,
}))

vi.mock('../composables/usePushNotifications', () => ({
  usePushNotifications: () => ({
    support: ref(state.support),
    permission: ref(state.permission),
    enabled: ref(state.enabled),
    busy: ref(false),
    refresh: state.refresh,
    enable: state.enable,
    disable: state.disable,
    sendTest: state.sendTest,
  }),
}))

const t = i18n.global.t

beforeAll(() => {
  activateI18nLocale('en')
})

beforeEach(() => {
  vi.clearAllMocks()
  state.support = 'supported'
  state.permission = 'default'
  state.enabled = false
  state.refresh.mockResolvedValue(undefined)
  state.enable.mockResolvedValue('enabled')
  state.disable.mockResolvedValue(true)
})

describe('PushNotificationToggle', () => {
  it('offers the device switch where push is supported', () => {
    const wrapper = mount(PushNotificationToggle)

    expect(wrapper.find('[data-testid="push-device-toggle"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="push-ios-install"]').exists()).toBe(false)
    expect(state.refresh).toHaveBeenCalled()
  })

  it('turns push on from the tap itself', async () => {
    const wrapper = mount(PushNotificationToggle)

    await wrapper.get('[data-testid="push-device-toggle"]').trigger('click')

    expect(state.enable).toHaveBeenCalledTimes(1)
  })

  it('turns push off when it is on', async () => {
    state.enabled = true
    const wrapper = mount(PushNotificationToggle)

    await wrapper.get('[data-testid="push-device-toggle"]').trigger('click')

    expect(state.disable).toHaveBeenCalledTimes(1)
    expect(state.enable).not.toHaveBeenCalled()
  })

  it('shows Home Screen steps instead of the switch on iPhone Safari', () => {
    state.support = 'ios-install'
    const wrapper = mount(PushNotificationToggle)

    expect(wrapper.find('[data-testid="push-device-toggle"]').exists()).toBe(false)
    const steps = wrapper.get('[data-testid="push-ios-install"]')
    expect(steps.text()).toContain(t('notifications.preferences.push.iosTitle'))
    expect(steps.findAll('li').map((li) => li.text())).toEqual([
      t('notifications.preferences.push.iosStepSafari'),
      t('notifications.preferences.push.iosStepShare'),
      t('notifications.preferences.push.iosStepAdd'),
      t('notifications.preferences.push.iosStepOpen'),
    ])
  })

  it('explains a blocked permission and locks the switch', () => {
    state.permission = 'denied'
    const wrapper = mount(PushNotificationToggle)

    expect(wrapper.get('[data-testid="push-hint"]').text()).toBe(t('notifications.preferences.push.blocked'))
    expect(wrapper.get('[data-testid="push-device-toggle"]').attributes('disabled')).toBeDefined()
  })

  it('says why on a browser without push', () => {
    state.support = 'unsupported'
    const wrapper = mount(PushNotificationToggle)

    expect(wrapper.find('[data-testid="push-device-toggle"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="push-hint"]').text()).toBe(t('notifications.preferences.push.unsupported'))
  })

  it('sends a localized test and shows the counts', async () => {
    state.sendTest.mockResolvedValue({ kind: 'sent', result: { devices: 2, sent: 1, failed: 0, expired: 1 } })
    const wrapper = mount(PushNotificationToggle)

    await wrapper.get('[data-testid="push-test-button"]').trigger('click')
    await flushPromises()

    expect(state.sendTest).toHaveBeenCalledWith({ title: t('notifications.preferences.push.testTitle'), body: t('notifications.preferences.push.testBody') })
    expect(wrapper.get('[data-testid="push-test-result"]').text()).toBe(
      t('notifications.preferences.push.testResult', { devices: 2, sent: 1, failed: 0, expired: 1 }),
    )
  })

  it('says when no device is registered, and when the server has sending off', async () => {
    state.sendTest.mockResolvedValueOnce({ kind: 'sent', result: { devices: 0, sent: 0, failed: 0, expired: 0 } })
    const wrapper = mount(PushNotificationToggle)
    await wrapper.get('[data-testid="push-test-button"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="push-test-result"]').text()).toBe(t('notifications.preferences.push.testNoDevices'))

    state.sendTest.mockResolvedValueOnce({ kind: 'disabled' })
    await wrapper.get('[data-testid="push-test-button"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="push-test-result"]').text()).toBe(t('notifications.preferences.push.testDisabled'))
  })
})
