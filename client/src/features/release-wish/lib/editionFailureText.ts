import type { ReleaseProfileMismatchFailure } from '@bookorbit/types'
import { formatList } from '@/i18n/formatters'

const EDITION_FAILURE_CODES = [
  'productionUnknown',
  'production',
  'narratorUnknown',
  'narrator',
  'excludedNarrator',
  'abridged',
  'publisherUnknown',
  'publisher',
  'missingWords',
  'forbiddenWord',
  'blockedWord',
] as const

export type EditionFailure = Extract<ReleaseProfileMismatchFailure, { code: (typeof EDITION_FAILURE_CODES)[number] }>

type WishText = (key: string, params?: Record<string, unknown>) => string

export function isEditionFailure(failure: ReleaseProfileMismatchFailure): failure is EditionFailure {
  return (EDITION_FAILURE_CODES as readonly string[]).includes(failure.code)
}

/**
 * Why a release missed a tier on an edition condition, in full (`short` false) for the tooltip or
 * cut to a chip. `source` names the indexer, for the conditions where it stated nothing.
 */
export function editionFailureText(wt: WishText, failure: EditionFailure, source: string, short: boolean): string {
  const key = `${short ? 'short' : 'failures'}.${failure.code}`
  switch (failure.code) {
    case 'productionUnknown':
      return wt(key, { source, expected: wt(`production.${failure.expected}`) })
    case 'production':
      return wt(key, { actual: wt(`production.${failure.actual}`), expected: wt(`production.${failure.expected}`) })
    case 'narratorUnknown':
    case 'publisherUnknown':
    case 'missingWords':
      return wt(key, { source, expected: formatList(failure.expected) })
    case 'narrator':
      return wt(key, { actual: formatList(failure.actual), expected: formatList(failure.expected) })
    case 'publisher':
      return wt(key, { actual: failure.actual, expected: formatList(failure.expected) })
    case 'excludedNarrator':
    case 'forbiddenWord':
    case 'blockedWord':
      return wt(key, { actual: failure.actual })
    case 'abridged':
      return wt(key)
  }
}
