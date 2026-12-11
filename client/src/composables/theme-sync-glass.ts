import type { ThemePreferences } from '@bookorbit/types'
import { GLASS_SLIDERS, clampWallpaperVersion, isGlassSettingValue, isWallpaper } from '@/lib/glass-settings'
import type { useThemeStore } from '@/stores/theme'

type ThemeStore = ReturnType<typeof useThemeStore>
export type GlassPreferences = Pick<
  ThemePreferences,
  'glassPanelOpacity' | 'glassPanelBlur' | 'wallpaper' | 'wallpaperBlur' | 'wallpaperDim' | 'reduceTransparency' | 'wallpaperVersion'
>

export function currentGlassPrefs(store: ThemeStore): Required<GlassPreferences> {
  return {
    glassPanelOpacity: store.glassPanelOpacity,
    glassPanelBlur: store.glassPanelBlur,
    wallpaper: store.wallpaper,
    wallpaperBlur: store.wallpaperBlur,
    wallpaperDim: store.wallpaperDim,
    reduceTransparency: store.reduceTransparency,
    wallpaperVersion: store.wallpaperVersion,
  }
}

export function sanitizeGlassPrefs(raw: Record<string, unknown>): GlassPreferences {
  const out: GlassPreferences = {}
  for (const slider of GLASS_SLIDERS) {
    const value = raw[slider]
    if (isGlassSettingValue(slider, value)) out[slider] = value
  }
  if (isWallpaper(raw.wallpaper)) out.wallpaper = raw.wallpaper
  if (typeof raw.reduceTransparency === 'boolean') out.reduceTransparency = raw.reduceTransparency
  if (raw.wallpaperVersion === 0 || clampWallpaperVersion(raw.wallpaperVersion) > 0) out.wallpaperVersion = raw.wallpaperVersion as number
  return out
}

/** `owner` is the signed-in user: an uploaded wallpaper's URL carries its owner, so another account never reuses it. */
export function applyGlassPrefs(store: ThemeStore, prefs: GlassPreferences, owner: number): void {
  if (prefs.wallpaper !== undefined) store.setWallpaper(prefs.wallpaper)
  for (const slider of GLASS_SLIDERS) {
    const value = prefs[slider]
    if (value !== undefined) store.setGlassSetting(slider, value)
  }
  if (prefs.reduceTransparency !== undefined) store.setReduceTransparency(prefs.reduceTransparency)
  if (prefs.wallpaperVersion !== undefined) store.setWallpaperVersion(prefs.wallpaperVersion, owner)
}
