import { flushPromises, shallowMount } from '@vue/test-utils'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { Permission, type NotificationPushPreferences } from '@bookorbit/types'
import { activateI18nLocale, i18n } from '@/i18n'
import { Button } from '@/components/ui/button'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'

import NotificationLevelSegmented from './NotificationLevelSegmented.vue'
import NotificationPreferences from './NotificationPreferences.vue'
import PushNotificationToggle from './PushNotificationToggle.vue'

const { loadPrefs, setPopupEnabled, account, apiMock } = vi.hoisted(() => ({
  loadPrefs: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  setPopupEnabled: vi.fn<(enabled: boolean) => Promise<void>>().mockResolvedValue(undefined),
  account: {
    value: {
      isSuperuser: false,
      permissions: [] as string[],
      settings: { notificationPreferences: {} } as { notificationPreferences: object; notificationPushPreferences?: NotificationPushPreferences },
    },
  },
  apiMock: vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(),
}))

vi.mock('@/lib/api', () => ({ api: apiMock }))

vi.mock('@/features/auth/composables/useAuth', () => ({
  useAuth: () => ({
    user: account,
    me: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  }),
}))

vi.mock('@/features/whats-new/composables/useWhatsNew', () => ({
  useWhatsNew: () => ({
    popupEnabled: { value: true },
    setPopupEnabled,
    loadPrefs,
  }),
}))

const t = i18n.global.t

function categoryLabels(wrapper: ReturnType<typeof shallowMount>): string[] {
  return wrapper.findAll('.settings-label').map((label) => label.text())
}

beforeAll(() => {
  activateI18nLocale('en')
})

beforeEach(() => {
  account.value = { isSuperuser: false, permissions: [], settings: { notificationPreferences: {} } }
  apiMock.mockReset()
  apiMock.mockResolvedValue({ ok: true, json: async () => ({}) } as Response)
})

function pushSwitch(wrapper: ReturnType<typeof shallowMount>, category: string) {
  return wrapper.get(`[data-testid="push-switch-${category}"]`).getComponent(ToggleSwitch)
}

async function save(wrapper: ReturnType<typeof shallowMount>) {
  const saveButton = wrapper.findAllComponents(Button).at(-1)!
  saveButton.vm.$emit('click')
  await flushPromises()
  const call = apiMock.mock.calls.find(([url]) => url === '/api/v1/users/me/settings')!
  return JSON.parse(String(call[1]!.body)) as { settings: Record<string, unknown> }
}

describe('NotificationPreferences', () => {
  it('uses compact spacing between notification groups and their panels', () => {
    const wrapper = shallowMount(NotificationPreferences, { props: { embedded: true } })

    expect(wrapper.find('.space-y-4').exists()).toBe(true)
    const appSection = wrapper.get('section[aria-labelledby="notification-group-app"]')
    expect(appSection.classes()).toContain('space-y-2')
    expect(appSection.get('.settings-group-label').classes()).not.toContain('mb-0')
  })

  it('hides read-aloud notifications from someone who cannot start a read-aloud', () => {
    const wrapper = shallowMount(NotificationPreferences, { props: { embedded: true } })

    expect(categoryLabels(wrapper)).not.toContain(t('notifications.preferences.categories.readAloud.label'))
    expect(categoryLabels(wrapper)).toContain(t('notifications.preferences.categories.fileRename.label'))
  })

  it('offers read-aloud notifications with the permission, and to a superuser', () => {
    account.value = { ...account.value, permissions: [Permission.LibraryGenerateReadAloud] }
    const permitted = shallowMount(NotificationPreferences, { props: { embedded: true } })
    expect(categoryLabels(permitted)).toContain(t('notifications.preferences.categories.readAloud.label'))

    account.value = { ...account.value, isSuperuser: true, permissions: [] }
    const superuser = shallowMount(NotificationPreferences, { props: { embedded: true } })
    expect(categoryLabels(superuser)).toContain(t('notifications.preferences.categories.readAloud.label'))
  })

  it('offers bulk action notifications only to someone who can start a bulk action', () => {
    const label = t('notifications.preferences.categories.bulkActions.label')
    expect(categoryLabels(shallowMount(NotificationPreferences, { props: { embedded: true } }))).not.toContain(label)

    account.value = { ...account.value, permissions: [Permission.LibraryEditMetadata] }
    expect(categoryLabels(shallowMount(NotificationPreferences, { props: { embedded: true } }))).toContain(label)

    account.value = { ...account.value, permissions: [Permission.LibraryEditMetadata, Permission.DemoRestricted] }
    expect(categoryLabels(shallowMount(NotificationPreferences, { props: { embedded: true } }))).not.toContain(label)
  })

  it('hides read-aloud notifications from a demo-restricted account even with the permission', () => {
    account.value = { ...account.value, permissions: [Permission.LibraryGenerateReadAloud, Permission.DemoRestricted] }
    const wrapper = shallowMount(NotificationPreferences, { props: { embedded: true } })

    expect(categoryLabels(wrapper)).not.toContain(t('notifications.preferences.categories.readAloud.label'))
  })

  it('puts the device push switch at the top of the page', () => {
    const wrapper = shallowMount(NotificationPreferences, { props: { embedded: true } })

    expect(wrapper.findComponent(PushNotificationToggle).exists()).toBe(true)
    expect(wrapper.find('section').attributes('aria-labelledby')).toBe('notification-group-push')
  })

  it('lists the watches category with a push switch, on by default, and a level control', () => {
    const wrapper = shallowMount(NotificationPreferences, { props: { embedded: true } })

    expect(categoryLabels(wrapper)).toContain(t('notifications.preferences.categories.watches.label'))
    expect(pushSwitch(wrapper, 'watches').props('modelValue')).toBe(true)
    expect(wrapper.findAllComponents(NotificationLevelSegmented).some((c) => c.props('category') === 'watches')).toBe(true)
  })

  it('lists the Goodreads reads category on its own, unmuted and pushing by default', () => {
    const wrapper = shallowMount(NotificationPreferences, { props: { embedded: true } })

    expect(categoryLabels(wrapper)).toContain(t('notifications.preferences.categories.readSync.label'))
    expect(pushSwitch(wrapper, 'readSync').props('modelValue')).toBe(true)
    expect(wrapper.findAllComponents(NotificationLevelSegmented).some((c) => c.props('category') === 'readSync')).toBe(true)
  })

  it('shows the category push defaults', () => {
    const wrapper = shallowMount(NotificationPreferences, { props: { embedded: true } })

    expect(pushSwitch(wrapper, 'scanning').props('modelValue')).toBe(false)
    expect(pushSwitch(wrapper, 'achievements').props('modelValue')).toBe(false)
  })

  it('saves a push switch without dropping other stored push choices or resending unrelated settings', async () => {
    account.value = {
      ...account.value,
      settings: { notificationPreferences: { scanning: 'all' }, notificationPushPreferences: { email: true, watches: false } },
    }
    const wrapper = shallowMount(NotificationPreferences, { props: { embedded: true } })

    pushSwitch(wrapper, 'scanning').vm.$emit('update:modelValue', true)
    await flushPromises()
    const body = await save(wrapper)

    expect(Object.keys(body.settings).sort()).toEqual(['notificationPreferences', 'notificationPushPreferences'])
    expect(body.settings['notificationPushPreferences']).toEqual({ email: true, watches: false, scanning: true })
  })

  it('keeps stored push choices when only a level changes', async () => {
    account.value = { ...account.value, settings: { notificationPreferences: {}, notificationPushPreferences: { email: true } } }
    const wrapper = shallowMount(NotificationPreferences, { props: { embedded: true } })

    wrapper
      .findAllComponents(NotificationLevelSegmented)
      .find((c) => c.props('category') === 'scanning')!
      .vm.$emit('update:modelValue', 'off')
    await flushPromises()
    const body = await save(wrapper)

    expect(body.settings['notificationPreferences']).toMatchObject({ scanning: 'off' })
    expect(body.settings['notificationPushPreferences']).toEqual({ email: true })
  })

  it('locks the push switch of a category whose level is off', async () => {
    account.value = { ...account.value, settings: { notificationPreferences: { scanning: 'off' } } }
    const wrapper = shallowMount(NotificationPreferences, { props: { embedded: true } })

    expect(pushSwitch(wrapper, 'scanning').props('disabled')).toBe(true)
    expect(pushSwitch(wrapper, 'metadata').props('disabled')).toBe(false)
  })
})
