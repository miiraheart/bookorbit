/** Four tabs she picks, then More, which opens the drawer with everything else. */
export const PHONE_TAB_LIMIT = 4

/** Home, her libraries, search and what to read next, until she chooses. */
export const DEFAULT_PHONE_TABS = ['dashboard', 'libraries', 'search', 'next-up'] as const

export interface PhoneNavPrefs {
  enabled: boolean
  tabs: string[]
}

/**
 * The stored choice, read safely. Unknown ids are kept, so a tab a newer app added survives a visit
 * from an older one; they are skipped when the bar is drawn. An edit saves the tabs as drawn, which
 * drops those ids and any tab she may no longer see.
 */
export function parsePhoneNav(raw: unknown): PhoneNavPrefs {
  const value = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const tabs = Array.isArray(value.tabs) ? [...new Set(value.tabs.filter((id): id is string => typeof id === 'string'))] : []
  return { enabled: value.enabled !== false, tabs: tabs.slice(0, PHONE_TAB_LIMIT) }
}

/** The tabs shown: her choice where she may see it, then the defaults, then the rest of what she may see. */
export function chosenPhoneTabs(prefs: PhoneNavPrefs, available: readonly string[]): string[] {
  const allowed = new Set(available)
  const tabs: string[] = []
  for (const id of [...prefs.tabs, ...DEFAULT_PHONE_TABS, ...available]) {
    if (tabs.length === PHONE_TAB_LIMIT) break
    if (allowed.has(id) && !tabs.includes(id)) tabs.push(id)
  }
  return tabs
}
