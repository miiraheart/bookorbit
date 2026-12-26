import { describe, expect, it } from 'vitest'

import { suggestionSourcesLabel } from './series-index-suggestion-label'

const t = (key: string) => key

describe('suggestionSourcesLabel', () => {
  it('names one source, or both when they agree', () => {
    expect(suggestionSourcesLabel(t, ['title'])).toBe('series.numbering.sources.title')
    expect(suggestionSourcesLabel(t, ['folder'])).toBe('series.numbering.sources.folder')
    expect(suggestionSourcesLabel(t, ['folder', 'title'])).toBe('series.numbering.sources.both')
  })
})
