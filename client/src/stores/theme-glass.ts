import { ref, watch, type Ref } from 'vue'
import { DEFAULT_WALLPAPER, type Style, type Wallpaper } from '@bookorbit/types'
import { clampGlassSetting, clampWallpaperVersion, isWallpaper, type GlassPreset, type GlassSlider } from '@/lib/glass-settings'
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

  const sliders: Record<GlassSlider, Ref<number>> = { glassPanelOpacity, glassPanelBlur, wallpaperBlur, wallpaperDim }

  function setGlassSetting(slider: GlassSlider, value: number) {
    sliders[slider].value = clampGlassSetting(slider, value)
  }

  function setWallpaper(next: Wallpaper) {
    wallpaper.value = next
  }

  function setReduceTransparency(reduce: boolean) {
    reduceTransparency.value = reduce
  }

  function setWallpaperVersion(version: number) {
    wallpaperVersion.value = clampWallpaperVersion(version)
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
    [wallpaper, wallpaperVersion, appliedStyle] as const,
    ([id, version, style]) => {
      if (id === 'custom' && version > 0) void showCustomWallpaper(root, version, style === 'glass')
      else clearCustomWallpaper(root)
    },
    SYNC,
  )

  for (const [key, source] of Object.entries({ ...sliders, wallpaper, reduceTransparency, wallpaperVersion })) {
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
    setGlassSetting,
    setWallpaper,
    setReduceTransparency,
    setWallpaperVersion,
    applyGlassPreset,
  }
}
