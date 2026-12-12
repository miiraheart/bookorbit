# client/AGENTS.md

Vue 3 single-page app: `<script setup lang="ts">`, Tailwind v4 with theme tokens, shadcn-vue parts on reka-ui in `src/components/ui`, vue-i18n, vitest. Read the root `AGENTS.md` first; its Fork Rules apply here.

## Rules

- Before building a page, a panel or a row, open two existing pages that show the same kind of thing and use the parts they use. Load the `designing-ui` skill: it is the index of shared parts.
- Never add a second implementation of a part that exists. If the part cannot do what the page needs, give it a slot or a prop.
- A new `.vue` file under `src/features` is listed in `ui-registry.json` in the same change (`src/__tests__/ui-registry.spec.ts` fails otherwise).
- Colours, spacing and radius come from the tokens in `src/assets/theme`. No hardcoded colour, no faded text (`text-foreground/90`): `scripts/validate-styles.mjs` fails on it.
- Every string a person reads goes through `t()`, with the key in English and French. `scripts/validate-locales.mjs` fails on a missing key.
- Icons from `@lucide/vue` only.
- Screen work is checked in the browser, at phone and desktop width, never by reading the code alone.

## Skills

- **Add a page**: route in `src/router/index.ts` with a lazy import. Set `meta: { titleRow: true }` only when the view mounts `components/page-header/PageTitleRow.vue`: the flag hides the phone top bar, and `PageTitleRow` is what brings the menu and the search back. Title and subtitle through `PageTitleRow` and its `#subtitle` slot. Filters, sort, view switch and search through `components/browse-header` (`BrowseHeader`, `BrowseSortControl`, `BrowseViewControls`, `BrowseSearchField`). A list of entities through `components/entity-index/EntityIndexView.vue`. Nothing to show: `components/EmptyState.vue`. Failed to load: `components/LoadErrorPanel.vue`. Not found: `components/EntityNotFound.vue`. Loading: `components/ui/skeleton`.
- **Show books**: a grid uses `features/book/components/BookCoverCard.vue`, a list uses `features/book/components/BookListRow.vue`, a cover uses `BookCoverArtwork.vue` with `BookCoverPlaceholder.vue` and `BookCoverSkeleton.vue`. What the page adds (a position, a drag handle, a note, a due date) goes into a slot or a prop of those parts. Selection uses `components/SelectionActionBar.vue`.
- **Add a fact or an action to a book**: a book's details are shown in four places: `features/book/components/detail` (the book page), `features/book/components/BookQuickView.vue`, `features/goodreads/components/detail` (a Goodreads book) and `features/discover/components/DiscoverBookSheet.vue`, which reuses the Goodreads parts. Add it once, in shared code, and check all four in the browser.
- **Add a sheet or a dialog**: `components/ui/sheet`, `components/FormSheet.vue` for a form, `ConfirmDialog` for a yes or no. Backdrops use `bg-scrim`.
- **Show a status**: a book request uses `RequestStatusBadge` from `features/book-requests`; a job uses `features/jobs/components/JobStatusBadge.vue`; anything else uses `components/ui/badge`. Never plain text.
- **Give a job its wording**: `features/jobs/lib/job-presentation.ts` for the icon, `jobsArea.types.<type>` in the English and French catalogs for the label, the running line, the result and the failure reasons.
- **Check your change**: from `client/`: `node ./scripts/validate-locales.mjs`, `node ./scripts/validate-styles.mjs`, `pnpm exec oxlint src`, `pnpm exec eslint <files>`, `pnpm exec vitest run <spec or folder>`, `pnpm type-check`. The whole gate: `bash scripts/fork/gate.sh` from the repository root. Then the `verifying-changes` skill.
