import { ref, watch, type Ref } from 'vue'
import { DEFAULT_WALLPAPER, WALLPAPER_DIM_DEFAULT, type Style, type Wallpaper } from '@bookorbit/types'
import {
  CUSTOM_WALLPAPER_DIM_DEFAULT,
  clampGlassSetting,
  clampWallpaperVersion,
  isPhotoWallpaper,
  isWallpaper,
  type GlassPreset,
  type GlassSlider,
} from '@/lib/glass-settings'
import { clearCustomWallpaper, showCustomWallpaper } from '@/lib/wallpaper-image'
import { storage } from '@/services/storage'

const SYNC = { immediate: true, flush: 'sync' } as const

export function createGlassAppearance(root: HTMLElement, appliedStyle: Ref<Style>) {
  const storedSlider = (slider: GlassSlider) => ref(clampGlassSetting(slider, storage.get<unknown>(slider, null)))

  const glassPanelOpacity = storedSlider('glassPanelOpacity')
  const glassPanelBlur = storedSlider('glassPanelBlur')
  const wallpaperBlur = storedSlider('wallpaperBlur')
  const wallpaperDim = storedSlider('wallpaperDim')
  const storedWallpaper = storage.get<unknown>('wallpaper', DEFAULT_WALLPAPER)
  const wallpaper = ref<Wallpaper>(isWallpaper(storedWallpaper) ? storedWallpaper : DEFAULT_WALLPAPER)
  const reduceTransparency = ref(storage.get<unknown>('reduceTransparency', false) === true)
  const wallpaperVersion = ref(clampWallpaperVersion(storage.get<unknown>('wallpaperVersion', 0)))
  const wallpaperOwner = ref(clampWallpaperVersion(storage.get<unknown>('wallpaperOwner', 0)))

  const sliders: Record<GlassSlider, Ref<number>> = { glassPanelOpacity, glassPanelBlur, wallpaperBlur, wallpaperDim }

  function setGlassSetting(slider: GlassSlider, value: number) {
    sliders[slider].value = clampGlassSetting(slider, value)
  }

  function setWallpaper(next: Wallpaper) {
    const entering = isPhotoWallpaper(next) && !isPhotoWallpaper(wallpaper.value)
    const leaving = !isPhotoWallpaper(next) && isPhotoWallpaper(wallpaper.value)
    if (entering && wallpaperDim.value === WALLPAPER_DIM_DEFAULT) wallpaperDim.value = CUSTOM_WALLPAPER_DIM_DEFAULT
    if (leaving && wallpaperDim.value === CUSTOM_WALLPAPER_DIM_DEFAULT) wallpaperDim.value = WALLPAPER_DIM_DEFAULT
    wallpaper.value = next
  }

  function setReduceTransparency(reduce: boolean) {
    reduceTransparency.value = reduce
  }

  function setWallpaperVersion(version: number, owner: number) {
    wallpaperVersion.value = clampWallpaperVersion(version)
    wallpaperOwner.value = wallpaperVersion.value > 0 ? clampWallpaperVersion(owner) : 0
  }

  function forgetCustomWallpaper() {
    if (wallpaper.value === 'custom') setWallpaper(DEFAULT_WALLPAPER)
    setWallpaperVersion(0, 0)
  }

  function applyGlassPreset(preset: GlassPreset) {
    wallpaper.value = preset.wallpaper
    setGlassSetting('wallpaperDim', preset.wallpaperDim)
    setGlassSetting('wallpaperBlur', preset.wallpaperBlur)
    setGlassSetting('glassPanelOpacity', preset.glassPanelOpacity)
    setGlassSetting('glassPanelBlur', preset.glassPanelBlur)
  }

  watch(glassPanelOpacity, (value) => root.style.setProperty('--glass-user-panel-opacity', `${value}%`), SYNC)
  watch(glassPanelBlur, (value) => root.style.setProperty('--glass-user-panel-blur', `${value}px`), SYNC)
  watch(wallpaperBlur, (value) => root.style.setProperty('--wallpaper-blur', `${value}px`), SYNC)
  watch(wallpaperDim, (value) => root.style.setProperty('--wallpaper-dim', `${value}%`), SYNC)
  watch(wallpaper, (value) => root.setAttribute('data-wallpaper', value), SYNC)
  watch(reduceTransparency, (reduce) => root.toggleAttribute('data-glass-solid', reduce), SYNC)
  watch(
    [wallpaper, wallpaperVersion, wallpaperOwner, appliedStyle] as const,
    ([id, version, owner, style]) => {
      if (id === 'custom' && version > 0 && owner > 0) void showCustomWallpaper(root, owner, version, style === 'glass')
      else clearCustomWallpaper(root)
    },
    SYNC,
  )

  for (const [key, source] of Object.entries({ ...sliders, wallpaper, reduceTransparency, wallpaperVersion, wallpaperOwner })) {
    watch(source, (value) => storage.set(key, value), { immediate: true })
  }

  return {
    glassPanelOpacity,
    glassPanelBlur,
    wallpaper,
    wallpaperBlur,
    wallpaperDim,
    reduceTransparency,
    wallpaperVersion,
    wallpaperOwner,
    setGlassSetting,
    setWallpaper,
    setReduceTransparency,
    setWallpaperVersion,
    forgetCustomWallpaper,
    applyGlassPreset,
  }
}
