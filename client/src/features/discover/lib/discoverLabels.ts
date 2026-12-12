import type {
  DiscoverAppearance,
  DiscoverAward,
  DiscoverBasis,
  DiscoverHeroPick,
  DiscoverHoldings,
  DiscoverItem,
  DiscoverShelfKey,
  DiscoverTabKey,
} from '@bookorbit/types'
import { formatDate, formatNumber } from '@/i18n/formatters'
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

function shortDate(iso: string): string {
  return formatDate(new Date(`${iso}T12:00:00`), { day: 'numeric', month: 'short' })
}

/** A shelf's title; "Because you read" names the book, "Popular all-time" the genre. */
export function shelfTitle(dt: Translate, key: DiscoverShelfKey, params: Record<string, string>, tab: DiscoverTabKey): string {
  if (key === 'because-you-read' && params.genreTab) return dt('shelves.becauseGenre', { genre: dt(`tabs.${params.genreTab}`).toLowerCase() })
  return dt(`shelves.${key}`, { ...params, genre: dt(`tabs.${tab}`) })
}

/** The small print under a shelf title: how it was computed. */
export function basisText(dt: Translate, basis: DiscoverBasis | null): string | null {
  if (!basis) return null
  const { period, country } = basis.params
  switch (basis.key) {
    case 'goodreadsChart':
      return dt(`basis.chart.${country}.${period}`)
    case 'goodreadsGenreWeek':
      return dt('basis.genreWeek')
    case 'nightly':
      return dt('basis.nightly', { nights: basis.params.nights, since: shortDate(String(basis.params.since)) })
    case 'globalFiltered':
    case 'globalFilteredShelf':
    case 'dated':
    case 'appleChart':
    case 'appleSoFar':
      return dt(`basis.${basis.key}.${period}`)
    case 'appleNightly':
      return dt(`basis.appleNightly.${period}`, { nights: basis.params.nights, since: shortDate(String(basis.params.since)) })
    case 'becauseGenre':
      return dt('basis.becauseGenre', { title: String(basis.params.title) })
    case 'hype':
    case 'gems':
      return dt(`basis.${basis.key}`, {
        rating: formatNumber(Number(basis.params.rating), { minimumFractionDigits: 1 }),
        ratings: formatNumber(Number(basis.params.ratings)),
        min: formatNumber(Number(basis.params.min)),
        max: formatNumber(Number(basis.params.max)),
      })
    default:
      return dt(`basis.${basis.key}`)
  }
}

/** The card's library line for a copy on the shelf: its formats, saying when only the ebook or the audiobook is there. */
export function holdingsLabel(dt: Translate, holdings: DiscoverHoldings | null): string | null {
  if (!holdings) return null
  const formats = holdings.formats.join(', ')
  if (holdings.ebook && holdings.audiobook) return dt('holdings.both', { formats })
  return dt(holdings.ebook ? 'holdings.ebook' : 'holdings.audiobook', { formats })
}

/** What a shelf lacks for this language and genre, in words; the small print under it says what is shown instead. */
export function noticeText(dt: Translate, notice: DiscoverBasis | null): string | null {
  if (!notice) return null
  const genre = notice.params.genre && notice.params.genre !== 'all' ? dt(`tabs.${notice.params.genre}`).toLowerCase() : ''
  if (notice.key === 'rankingStarts') {
    const nights = Number(notice.params.nights)
    return nights > 0 ? dt(`notice.rankingStarts.${notice.params.period}`, { count: nights }) : dt(`notice.rankingSoon.${notice.params.period}`)
  }
  if (notice.key === 'noGenreChart' || notice.key === 'noChart')
    return dt(`notice.${notice.key}.${notice.params.lang === 'fr' ? 'fr' : 'any'}`, { genre })
  return dt(`notice.${notice.key}.${genre ? 'genre' : 'all'}`, { genre })
}

/** Why a hero pick is featured: its place this week, its prize, or the shelf it came from. */
export function heroReason(dt: Translate, pick: DiscoverHeroPick): string {
  return dt(`hero.reasons.${pick.reason}`, pick.params)
}

/** The arrow's tooltip: compared with which night. */
export function movementText(dt: Translate, movement: string, comparedWith: string | null): string | null {
  return comparedWith ? dt(`movement.${movement}`, { date: shortDate(comparedWith) }) : null
}

/** One line of "Why it is on Discover" for each place a book shows up. */
export function appearanceLine(dt: Translate, place: DiscoverAppearance): string {
  const genre = place.tab === 'all' ? '' : dt(`tabs.${place.tab}`)
  if (place.award) return dt('awardChip', awardParams(dt, place.award))
  if (place.chart) return dt(`sheet.chart.${place.chart.country}.${place.chart.period}`, { rank: place.rank })
  if (place.list) return dt('sheet.listPlace', { rank: place.rank, title: place.list.title })
  if (place.shelf === 'trending') return dt('sheet.weekly', { rank: place.rank, genre })
  if (place.shelf === 'new') return dt('sheet.newRelease', { genre })
  if (place.shelf === 'popular') return dt('sheet.popular', { rank: place.rank, genre })
  return dt(`sheet.dated.${place.dated ?? 'year'}`, { rank: place.rank })
}
