/**
 * Appearance areas (theme phase 2). Each area paints through its own variables, so an appearance look or a
 * colour theme can restyle it in one place. A file listed under an area may not reach past them to the
 * shared paint it replaced.
 */
export const THEME_AREAS = [
  {
    name: 'navigation',
    variables: '--nav-fill, --nav-sheet-fill, --nav-edge, --nav-shadow, --nav-blur (.nav-backdrop), --nav-radius, --nav-icon, --nav-icon-active',
    files: [
      'components/AppSidebar.vue',
      'components/MobileShellBar.vue',
      'components/sidebar/',
      'components/ui/sidebar/',
      'features/settings/components/SettingsSidebar.vue',
      'features/settings/components/SettingsNav.vue',
    ],
    forbidden: /--shell-(?:surface|border|shadow|radius|backdrop)\b|\bshell-backdrop\b|\bbg-sidebar(?![\w-])/g,
  },
  {
    name: 'floating menus and dialogs',
    variables: '--overlay-float-* (fill, edge, radius, shadow, raised-shadow) and --overlay-dialog-* (fill, edge, radius, shadow)',
    files: [
      'components/ui/popover/PopoverContent.vue',
      'components/ui/dropdown-menu/DropdownMenuContent.vue',
      'components/ui/dropdown-menu/DropdownMenuSubContent.vue',
      'components/ui/ConfirmDialog.vue',
      'features/command-palette/components/CommandPalette.vue',
    ],
    forbidden: /\bbg-(?:popover|card)(?![\w-])|\bshadow-(?:md|lg|xl|2xl)\b|\brounded-lg\b/g,
  },
  {
    name: 'sheets and toasts',
    variables: '--overlay-sheet-fill, --overlay-sheet-edge, --overlay-sheet-shadow',
    files: ['components/ui/sheet/SheetContent.vue', 'components/ui/sonner/Sonner.vue'],
    forbidden: /\bbg-background(?![\w-])|\bshadow-(?:md|lg|xl|2xl)\b/g,
  },
]

/**
 * Dialogs still built straight on reka-ui's DialogContent instead of components/ui/DialogPanel.vue. Their frame
 * differs from the dialog role today (radius, shadow, fill, breakpoint), or they are media viewers and the command
 * palette. The list may only shrink: a new dialog uses DialogPanel, and a file that moves comes off the list.
 */
export const HAND_BUILT_DIALOGS = [
  'features/annotations/components/import/ImportBookField.vue',
  'features/annotations/components/import/ImportHighlightsDialog.vue',
  'features/book-dock/components/BookDockCoverPeek.vue',
  'features/book-generation/components/BookGenerationDialog.vue',
  'features/book-requests/components/ReleaseCoverLightbox.vue',
  'features/book/components/BookCoverLightbox.vue',
  'features/book/components/BookQuickView.vue',
  'features/book/components/BulkReadingStateDialog.vue',
  'features/book/components/metadata-match/MetadataMatchCoverCard.vue',
  'features/book/components/table/BookCoverDialog.vue',
  'features/command-palette/components/CommandPalette.vue',
  'features/custom-icons/components/IconUploadDialog.vue',
  'features/read-aloud/components/ReadAloudDialog.vue',
  'features/reader/cbz/components/ComicNoteDialog.vue',
  'features/reader/epub/components/BookmarkEditDialog.vue',
  'features/reader/shared/components/NoteDialog.vue',
  'features/smart-scope/components/SmartScopeTransferDialog.vue',
  'features/story-guide/components/sharing/StoryGuideDialog.vue',
  'features/taxonomy/components/TaxonomyMergeDialog.vue',
  'features/tools/bulk-rename/components/BulkRenameConfirmDialog.vue',
  'features/tools/bulk-rename/components/BulkRenameRunDialog.vue',
]

export function themeAreaOf(relativePath) {
  return THEME_AREAS.find((area) => area.files.some((entry) => (entry.endsWith('/') ? relativePath.startsWith(entry) : relativePath === entry)))
}
