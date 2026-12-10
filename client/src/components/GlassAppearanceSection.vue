<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import GlassPresetPicker from '@/components/GlassPresetPicker.vue'
import GlassSliderPicker from '@/components/GlassSliderPicker.vue'
import WallpaperPicker from '@/components/WallpaperPicker.vue'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'
import { GLASS_RANGES, GLASS_SLIDERS, wallpaperLabelKey } from '@/lib/glass-settings'
import { useThemeStore } from '@/stores/theme'

const props = defineProps<{ layout: 'popover' | 'sheet' | 'settings' }>()

const { t } = useI18n()
const themeStore = useThemeStore()
const touch = computed(() => props.layout === 'sheet')
const wallpaperLabel = computed(() => t(wallpaperLabelKey(themeStore.wallpaper)))
const labelClass = computed(() =>
  props.layout === 'popover' ? 'text-[13px] text-muted-foreground' : props.layout === 'sheet' ? 'text-sm font-medium text-foreground' : 'settings-label',
)
const sliderLabelClass = computed(() => (props.layout === 'settings' ? 'settings-label whitespace-nowrap' : 'text-[13px] whitespace-nowrap text-muted-foreground'))
</script>

<template>
  <div
    data-glass-section
    :class="{
      'space-y-4 border-t border-border pt-4': layout === 'popover',
      'space-y-3 rounded-lg border border-border bg-card p-3': layout === 'sheet',
      'settings-card': layout === 'settings',
    }"
  >
    <div :class="layout === 'settings' ? 'settings-row md:items-start' : 'space-y-2'">
      <div>
        <p :class="labelClass">{{ t('settings.appearance.theme.glass.presets') }}</p>
        <p v-if="layout === 'settings'" class="settings-hint">{{ t('settings.appearance.theme.glass.hint') }}</p>
      </div>
      <GlassPresetPicker :touch="touch" :class="layout === 'settings' ? 'md:w-80 md:shrink-0' : ''" />
    </div>

    <div :class="layout === 'settings' ? 'settings-row md:items-start' : 'space-y-2'">
      <div class="flex items-baseline justify-between gap-2">
        <p :class="labelClass">{{ t('settings.appearance.theme.glass.wallpaper') }}</p>
        <span class="truncate text-[13px] font-medium text-foreground">{{ wallpaperLabel }}</span>
      </div>
      <WallpaperPicker :touch="touch" :class="layout === 'settings' ? 'md:w-80 md:shrink-0' : ''" />
    </div>

    <div
      class="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-3"
      :class="layout === 'settings' ? 'bg-card px-4 py-3.5 md:px-5 md:py-4' : ''"
    >
      <template v-for="slider in GLASS_SLIDERS" :key="slider">
        <span :class="sliderLabelClass">{{ t(GLASS_RANGES[slider].labelKey) }}</span>
        <GlassSliderPicker :slider="slider" />
      </template>
    </div>

    <div class="flex items-center justify-between gap-3" :class="layout === 'settings' ? 'settings-row md:flex-row' : ''">
      <div class="min-w-0">
        <p :class="labelClass">{{ t('settings.appearance.theme.glass.reduceTransparency') }}</p>
        <p class="text-[12px] text-muted-foreground" :class="layout === 'settings' ? 'settings-hint' : ''">
          {{ t('settings.appearance.theme.glass.reduceTransparencyHint') }}
        </p>
      </div>
      <ToggleSwitch
        :model-value="themeStore.reduceTransparency"
        :aria-label="t('settings.appearance.theme.glass.reduceTransparency')"
        data-glass-reduce
        @update:model-value="themeStore.setReduceTransparency"
      />
    </div>
  </div>
</template>
