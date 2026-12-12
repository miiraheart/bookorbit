---
name: designing-ui
description: Use before building or changing any screen in client/src - a page, a panel, a row, a card, a sheet, an empty state. It is the index of the shared parts and the way to keep a new screen looking and behaving like the rest of the app. Load it before the first edit, and again before reporting screen work as done.
---

# Designing a screen in this app

Each kind of part has one home. A screen is assembled from these parts; what a screen needs beyond them goes into a slot or a prop of the part, never into a copy of it.

## Before the first edit

1. Name two existing pages that show the same kind of thing (a grid of books, a list with filters, a detail view, a settings panel). Open their view files and list the parts they import.
2. Take a screenshot of each at phone width (390) and desktop width (1440), while the "before" is still free.
3. Write down which shared part covers each element of the new screen. An element with no shared part is a question for the owner, not a licence to invent one.

## The parts

| Need | Part | Notes |
| --- | --- | --- |
| Page title, subtitle, phone menu and search | `client/src/components/page-header/PageTitleRow.vue` | Subtitle in the `#subtitle` slot. A route with `meta.titleRow: true` must mount it, or phones lose the menu |
| Filters, sort, view switch, search | `client/src/components/browse-header` | `BrowseHeader`, `BrowseSortControl`, `BrowseViewControls`, `BrowseSearchField`. Never a raw `<select>` or `<input type="search">` |
| A list of entities with grid and list views | `client/src/components/entity-index/EntityIndexView.vue` | As the Collections page does |
| Book in a grid | `client/src/features/book/components/BookCoverCard.vue` | Hover actions, quick view, menu, format badges, progress come with it |
| Book in a list | `client/src/features/book/components/BookListRow.vue` | |
| Cover | `BookCoverArtwork.vue`, `BookCoverSurface.vue`, `BookCoverPlaceholder.vue`, `BookCoverSkeleton.vue`, `BookCoverLightbox.vue` in `client/src/features/book/components` | Never a raw `<img>` |
| Series in a grid or a list | `client/src/features/series/components/SeriesGridCard.vue`, `SeriesIndexRow.vue` | |
| A row of covers on the dashboard | `client/src/features/dashboard/components/DashboardScroller.vue` | |
| Nothing to show | `client/src/components/EmptyState.vue` | Never a hand-made dashed box or a bare paragraph |
| Failed to load, not found | `client/src/components/LoadErrorPanel.vue`, `EntityNotFound.vue` | |
| Loading | `client/src/components/ui/skeleton` | A spinner only inside a button |
| Selection actions | `client/src/components/SelectionActionBar.vue` | |
| Sheet, form sheet, yes or no | `client/src/components/ui/sheet`, `client/src/components/FormSheet.vue`, `client/src/components/ui/ConfirmDialog.vue` | Backdrops use `bg-scrim` |
| Status of a request, of a job, of anything else | `RequestStatusBadge.vue` (book-requests), `JobStatusBadge.vue` (jobs), `client/src/components/ui/badge` | Never plain text |
| Genre and tag pills, format chips | `client/src/features/book/components/detail/details/BookTaxonomyPill.vue`, `client/src/features/book/components/BookFormatChip.vue` | |
| Message after an action | `vue-sonner` toast | |
| Colour, spacing, radius | tokens in `client/src/assets/theme` | No hardcoded colour, no faded text |

## A book's details

Four surfaces show one book: the book page (`features/book/components/detail`), the quick view (`features/book/components/BookQuickView.vue`), a Goodreads book (`features/goodreads/components/detail`) and the Discover sheet (`features/discover/components/DiscoverBookSheet.vue`, built from the Goodreads parts). The same book shows the same facts and offers the same actions on all four. A fact or an action is added once, in shared code, and checked on each.

## Before saying it is done

- Screenshots after, at the same two widths, next to the "before" ones and next to the two sibling pages. Look at them: spacing, alignment, contrast, the phone top bar, the empty state, the loading state.
- Open every page that uses a shared part you changed.
- `node ./scripts/validate-styles.mjs` and `node ./scripts/validate-locales.mjs` from `client/`, then the `verifying-changes` skill.
