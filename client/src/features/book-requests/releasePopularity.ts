import type { ReleaseCandidateItem } from '@bookorbit/types'

import { formatDate } from '@/i18n/formatters'

/**
 * Mirrors server/src/modules/book-request/indexers/release-popularity.ts, which ranks the
 * unattended grab. Both tests pin the same table, so the picker's "Most popular" sort and the
 * automation cannot drift apart unnoticed.
 */
const SEEDER_SATURATION = 60
const GRABS_SATURATION = 5000

type PopularityCounts = Pick<ReleaseCandidateItem, 'seeders'> & Partial<Pick<ReleaseCandidateItem, 'grabs'>>
type Translate = (key: string, values?: Record<string, unknown>) => string

function logShare(count: number | null | undefined, saturation: number): number | null {
  if (count === null || count === undefined || !Number.isFinite(count)) return null
  if (count <= 0) return 0
  return Math.min(1, Math.log10(count + 1) / Math.log10(saturation + 1))
}

/** A swarm by its seeders alone, a direct source by its downloads, as the server ranks them. */
export function popularityShare(release: PopularityCounts): number | null {
  return logShare(release.seeders, SEEDER_SATURATION) ?? logShare(release.grabs, GRABS_SATURATION)
}

export function hasPopularity(release: PopularityCounts): boolean {
  return popularityShare(release) !== null
}

export function downloadsText(release: PopularityCounts, t: Translate): string | null {
  const grabs = release.grabs
  if (typeof grabs !== 'number' || !Number.isFinite(grabs)) return null
  return t('bookRequests.releases.downloadCountPlural', { count: grabs })
}

export interface ReleaseDateText {
  short: string
  long: string
}

/**
 * A source that knows only the year pads it to January 1, and showing that as a day would claim a
 * precision nobody stated. The year is read in UTC, where the padding was written.
 */
export function releaseDateText(release: Pick<ReleaseCandidateItem, 'publishedAt' | 'publishedPrecision'>, t: Translate): ReleaseDateText | null {
  if (!release.publishedAt) return null
  const date = new Date(release.publishedAt)
  if (release.publishedPrecision === 'year') {
    const text = t('bookRequests.releases.publishedYear', { year: String(date.getUTCFullYear()) })
    return { short: text, long: text }
  }
  const short = formatDate(date, { dateStyle: 'medium' })
  return { short, long: t('bookRequests.releases.addedOn', { date: short }) }
}
