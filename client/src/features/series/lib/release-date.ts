import type { SeriesCatalogEntryView } from '@bookorbit/types'

import { formatDate } from '@/i18n/formatters'

const PRECISION: Record<'day' | 'month' | 'year', Intl.DateTimeFormatOptions> = {
  day: { day: 'numeric', month: 'long', year: 'numeric' },
  month: { month: 'long', year: 'numeric' },
  year: { year: 'numeric' },
}

/** A release date no more exact than the provider was: a year stays a year. Null when none is known. */
export function releaseDateLabel(entry: Pick<SeriesCatalogEntryView, 'releaseDate' | 'releasePrecision'>): string | null {
  if (!entry.releaseDate || entry.releasePrecision === 'none') return null
  return formatDate(new Date(`${entry.releaseDate}T00:00:00Z`), { ...PRECISION[entry.releasePrecision], timeZone: 'UTC' })
}
