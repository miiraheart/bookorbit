import { NOTIFICATION_CATEGORY_IDS, categoryPushDefault, type NotificationCategory, type NotificationPushPreferences } from '@bookorbit/types'

export type PushSwitchMap = Record<NotificationCategory, boolean>

function storedChoice(stored: NotificationPushPreferences | null | undefined, category: NotificationCategory): boolean | undefined {
  const value: unknown = stored?.[category]
  return typeof value === 'boolean' ? value : undefined
}

/** What each category switch shows: the stored choice, else the category default. */
export function resolvePushSwitches(stored: NotificationPushPreferences | null | undefined): PushSwitchMap {
  const result = {} as PushSwitchMap
  for (const category of NOTIFICATION_CATEGORY_IDS) result[category] = storedChoice(stored, category) ?? categoryPushDefault(category)
  return result
}

/**
 * The map to write back. The server replaces the whole `notificationPushPreferences` key, so every
 * stored choice is carried over; only switches the user actually moved become explicit, and an
 * untouched category keeps following its default.
 */
export function mergePushPreferences(stored: NotificationPushPreferences | null | undefined, switches: PushSwitchMap): NotificationPushPreferences {
  const resolved = resolvePushSwitches(stored)
  const merged: NotificationPushPreferences = {}
  for (const category of NOTIFICATION_CATEGORY_IDS) {
    const choice = storedChoice(stored, category)
    if (choice !== undefined) merged[category] = choice
    if (switches[category] !== resolved[category]) merged[category] = switches[category]
  }
  return merged
}

export function pushSwitchesChanged(stored: NotificationPushPreferences | null | undefined, switches: PushSwitchMap): boolean {
  const resolved = resolvePushSwitches(stored)
  return NOTIFICATION_CATEGORY_IDS.some((category) => switches[category] !== resolved[category])
}
