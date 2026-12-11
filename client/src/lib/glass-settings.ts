import {
  GLASS_PANEL_BLUR_DEFAULT,
  GLASS_PANEL_BLUR_MAX,
  GLASS_PANEL_BLUR_MIN,
  GLASS_PANEL_OPACITY_DEFAULT,
  GLASS_PANEL_OPACITY_MAX,
  GLASS_PANEL_OPACITY_MIN,
  WALLPAPER_BLUR_DEFAULT,
  WALLPAPER_BLUR_MAX,
  WALLPAPER_BLUR_MIN,
  WALLPAPER_DIM_DEFAULT,
  WALLPAPER_DIM_MAX,
  WALLPAPER_DIM_MIN,
  WALLPAPER_IDS,
  type Wallpaper,
} from '@bookorbit/types'

export type GlassSlider = 'glassPanelOpacity' | 'glassPanelBlur' | 'wallpaperBlur' | 'wallpaperDim'

export interface GlassRange {
  min: number
  max: number
  fallback: number
  unit: '%' | 'px'
  labelKey: string
}

export const GLASS_RANGES: Record<GlassSlider, GlassRange> = {
  glassPanelOpacity: {
    min: GLASS_PANEL_OPACITY_MIN,
    max: GLASS_PANEL_OPACITY_MAX,
    fallback: GLASS_PANEL_OPACITY_DEFAULT,
    unit: '%',
    labelKey: 'settings.appearance.theme.glass.panelOpacity',
  },
  glassPanelBlur: {
    min: GLASS_PANEL_BLUR_MIN,
    max: GLASS_PANEL_BLUR_MAX,
    fallback: GLASS_PANEL_BLUR_DEFAULT,
    unit: 'px',
    labelKey: 'settings.appearance.theme.glass.panelBlur',
  },
  wallpaperBlur: {
    min: WALLPAPER_BLUR_MIN,
    max: WALLPAPER_BLUR_MAX,
    fallback: WALLPAPER_BLUR_DEFAULT,
    unit: 'px',
    labelKey: 'settings.appearance.theme.glass.wallpaperBlur',
  },
  wallpaperDim: {
    min: WALLPAPER_DIM_MIN,
    max: WALLPAPER_DIM_MAX,
    fallback: WALLPAPER_DIM_DEFAULT,
    unit: '%',
    labelKey: 'settings.appearance.theme.glass.wallpaperDim',
  },
}

export const GLASS_SLIDERS = Object.keys(GLASS_RANGES) as GlassSlider[]

export function clampGlassSetting(slider: GlassSlider, value: unknown): number {
  const { min, max, fallback } = GLASS_RANGES[slider]
  const numeric = typeof value === 'number' ? value : Number.NaN
  if (!Number.isFinite(numeric)) return fallback
  return Math.min(max, Math.max(min, Math.round(numeric)))
}

export function isGlassSettingValue(slider: GlassSlider, value: unknown): value is number {
  const { min, max } = GLASS_RANGES[slider]
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

export function clampWallpaperVersion(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0
}

export function isWallpaper(value: unknown): value is Wallpaper {
  return WALLPAPER_IDS.includes(value as Wallpaper)
}

export const PICTURE_WALLPAPERS = ['flames', 'rings', 'chroma', 'citrus', 'celestials'] as const satisfies readonly Wallpaper[]
type PictureWallpaper = (typeof PICTURE_WALLPAPERS)[number]

export const BUILT_IN_WALLPAPERS = WALLPAPER_IDS.filter((id) => id !== 'none' && id !== 'custom' && !isPictureWallpaper(id))

export function isPictureWallpaper(id: Wallpaper): id is PictureWallpaper {
  return (PICTURE_WALLPAPERS as readonly Wallpaper[]).includes(id)
}

/** A picture, painted or uploaded, rather than a calm gradient: it starts under the stronger dim. */
export function isPhotoWallpaper(id: Wallpaper): boolean {
  return id === 'custom' || isPictureWallpaper(id)
}

export function pictureWallpaperUrl(id: PictureWallpaper, size: 'full' | 'thumb'): string {
  return size === 'full' ? `/wallpapers/${id}.webp` : `/wallpapers/thumbs/${id}.webp`
}

export function wallpaperLabelKey(id: Wallpaper): string {
  return `settings.appearance.theme.glass.wallpapers.${id}`
}

/** A picture starts under a stronger dim than the built-in gradients, which are calm by design. */
export const CUSTOM_WALLPAPER_DIM_DEFAULT = 50

export function wallpaperEndpoint(owner: number): string {
  return `/api/v1/users/${owner}/wallpaper`
}

export function customWallpaperUrl(owner: number, version: number): string {
  return `${wallpaperEndpoint(owner)}?v=${version}`
}

export interface GlassPreset {
  id: 'frosted' | 'clear' | 'midnight' | 'paper'
  wallpaper: Exclude<Wallpaper, 'none' | 'custom'>
  wallpaperDim: number
  wallpaperBlur: number
  glassPanelOpacity: number
  glassPanelBlur: number
}

export const GLASS_PRESETS: readonly GlassPreset[] = [
  { id: 'frosted', wallpaper: 'aurora', wallpaperDim: 35, wallpaperBlur: 0, glassPanelOpacity: 55, glassPanelBlur: 16 },
  { id: 'clear', wallpaper: 'lagoon', wallpaperDim: 10, wallpaperBlur: 0, glassPanelOpacity: 35, glassPanelBlur: 8 },
  { id: 'midnight', wallpaper: 'nebula', wallpaperDim: 55, wallpaperBlur: 12, glassPanelOpacity: 70, glassPanelBlur: 24 },
  { id: 'paper', wallpaper: 'meadow', wallpaperDim: 70, wallpaperBlur: 24, glassPanelOpacity: 88, glassPanelBlur: 6 },
]
