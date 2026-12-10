import type { DiscoverAward, DiscoverItem } from '@bookorbit/types'
import { otherAward } from './discoverItem'

type Translate = (key: string, params?: Record<string, unknown>) => string

function awardParams(dt: Translate, award: DiscoverAward) {
  return { name: award.name, year: award.year, role: dt(`roles.${award.role}`) }
}

/** What a card says it is shown for: its prize and year, or its place on this week's list. */
export function itemBadge(dt: Translate, item: DiscoverItem): string | null {
  if (item.award) return dt('awardChip', awardParams(dt, item.award))
  if (item.trendingRank !== null) return dt('trendingRank', { rank: item.trendingRank })
  return null
}

/** The short badge of an award card ("2025 winner"), its prize named on its own line under it. */
export function awardYearRole(dt: Translate, award: DiscoverAward): string {
  return dt('awardYearRole', awardParams(dt, award))
}

/** "also: Booker Prize 2025 winner" when the book shows up under another prize too. */
export function alsoNote(dt: Translate, item: DiscoverItem): string | null {
  const award = otherAward(item)
  return award ? dt('also', awardParams(dt, award)) : null
}
