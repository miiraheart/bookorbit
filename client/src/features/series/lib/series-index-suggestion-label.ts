import type { SeriesIndexSuggestionSource } from '@bookorbit/types'

type Translate = (key: string, values?: Record<string, unknown>) => string

/** Where a suggested position was read, as a person says it: "the title", "the title and the folder". */
export function suggestionSourcesLabel(t: Translate, sources: readonly SeriesIndexSuggestionSource[]): string {
  if (sources.includes('title') && sources.includes('folder')) return t('series.numbering.sources.both')
  return t(`series.numbering.sources.${sources[0] ?? 'title'}`)
}
