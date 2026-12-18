/**
 * Appearance areas (theme phase 2). Each area paints through its own variables, so an appearance look or a
 * colour theme can restyle it in one place. A file listed under an area may not reach past them to the
 * shared shell or sidebar paint it replaced.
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
    // A popover opened from the sidebar belongs to the overlays.
    except: ['components/sidebar/SidebarSectionPopover.vue'],
    forbidden: /--shell-(?:surface|border|shadow|radius|backdrop)\b|\bshell-backdrop\b|\bbg-sidebar(?![\w-])/g,
  },
]

export function themeAreaOf(relativePath) {
  return THEME_AREAS.find(
    (area) =>
      !area.except.includes(relativePath) &&
      area.files.some((entry) => (entry.endsWith('/') ? relativePath.startsWith(entry) : relativePath === entry)),
  )
}
