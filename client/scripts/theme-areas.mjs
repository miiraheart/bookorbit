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

export function themeAreaOf(relativePath) {
  return THEME_AREAS.find((area) => area.files.some((entry) => (entry.endsWith('/') ? relativePath.startsWith(entry) : relativePath === entry)))
}
