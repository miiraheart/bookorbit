export type SortDirection = 'asc' | 'desc'
export type SeriesListSort = 'name' | 'bookCount' | 'lastAddedAt' | 'readProgress'
export type SeriesBookSort = 'seriesIndex' | 'title' | 'addedAt'
export type CompletionStatus = 'not_started' | 'in_progress' | 'complete' | 'has_gaps'

/** Cards fan each series' covers; list lays them out as a sortable ledger of rows. */
export type SeriesViewMode = 'cards' | 'list'

export type SeriesGrouping = 'none' | 'letter' | 'library' | 'status'

/** The two views of a series page: every book of it, or only the reader's own. */
export type SeriesDetailTab = 'full' | 'library'

/** What a book card asks its page to do. 'move-to-library' is part of the shared card contract; the series page does not opt in. */
export type SeriesBookAction = 'quick-view' | 'add-to-collection' | 'move-to-library' | 'delete'
