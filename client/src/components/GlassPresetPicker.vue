<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { GLASS_PRESETS, type GlassPreset } from '@/lib/glass-settings'
import { useThemeStore } from '@/stores/theme'

const props = withDefaults(defineProps<{ touch?: boolean }>(), { touch: false })

const { t } = useI18n()
const themeStore = useThemeStore()

function isActive(preset: GlassPreset): boolean {
  return (
    themeStore.wallpaper === preset.wallpaper &&
    themeStore.wallpaperDim === preset.wallpaperDim &&
    themeStore.wallpaperBlur === preset.wallpaperBlur &&
    themeStore.glassPanelOpacity === preset.glassPanelOpacity &&
    themeStore.glassPanelBlur === preset.glassPanelBlur
  )
}
</script>

<template>
  <div class="grid grid-cols-4 gap-2">
    <button
      v-for="preset in GLASS_PRESETS"
      :key="preset.id"
      type="button"
      class="group flex min-w-0 flex-col items-center gap-1 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      :aria-pressed="isActive(preset)"
      :data-glass-preset="preset.id"
      @click="themeStore.applyGlassPreset(preset)"
    >
      <span
        class="wallpaper-tile relative flex w-full items-center justify-center overflow-hidden ring-2 transition-all"
        :class="[
          props.touch ? 'h-12 rounded-md' : 'h-10 rounded-xs',
          isActive(preset) ? 'ring-primary' : 'ring-border group-hover:ring-muted-foreground/40',
        ]"
        :style="{ backgroundImage: `var(--wallpaper-${preset.wallpaper})` }"
      >
        <span
          class="h-1/2 w-2/3 rounded-[3px] border border-white/40"
          :style="{ backgroundColor: `color-mix(in oklch, var(--card) ${preset.glassPanelOpacity}%, transparent)` }"
        />
      </span>
      <span class="w-full truncate text-center text-[11px] text-muted-foreground group-aria-pressed:font-medium group-aria-pressed:text-foreground">
        {{ t(`settings.appearance.theme.glass.presetOptions.${preset.id}`) }}
      </span>
    </button>
  </div>
</template>
