import type { DiscoverAward, DiscoverItem } from '@bookorbit/types'
import { formatDate } from '@/i18n/formatters'

/** The library copy an item points at, when the library has one. */
export function heldBookId(item: DiscoverItem): number | null {
  return item.bookIds[0] ?? null
}

export function goodreadsBookUrl(item: DiscoverItem): string {
  return `https://www.goodreads.com/book/show/${encodeURIComponent(item.goodreadsId ?? item.key)}`
}

/** Another prize this book shows up under, for the small "also" note; trending twins of the same list are left out. */
export function otherAward(item: DiscoverItem): DiscoverAward | null {
  const shown = item.award
  const other = item.appearances.find(
    ({ award }) => award && (!shown || award.key !== shown.key || award.year !== shown.year),
  )
  return other?.award ?? null
}

const RELEASE_RE = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/

/** An announced release as the reader's locale writes it: "12 janvier 2027", or "janvier 2027" when only the month is known. */
export function formatRelease(value: string | null): string | null {
  const match = value ? RELEASE_RE.exec(value) : null
  if (!match) return null
  const date = new Date(Number(match[1]), Number(match[2]) - 1, match[3] ? Number(match[3]) : 1)
  return formatDate(date, match[3] ? { day: 'numeric', month: 'long', year: 'numeric' } : { month: 'long', year: 'numeric' })
}

/** Announced and not out yet: a day after today, or a month not yet past. */
export function isUpcoming(value: string | null, now: Date = new Date()): boolean {
  const match = value ? RELEASE_RE.exec(value) : null
  if (!match) return false
  const pad = (n: number) => String(n).padStart(2, '0')
  const month = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`
  return match[3] ? value! > `${month}-${pad(now.getDate())}` : value! >= month
}
