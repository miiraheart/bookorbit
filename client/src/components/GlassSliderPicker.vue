<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatNumber } from '@/i18n/formatters'
import { GLASS_RANGES, type GlassSlider } from '@/lib/glass-settings'
import { useThemeStore } from '@/stores/theme'

const props = defineProps<{ slider: GlassSlider }>()

const { t } = useI18n()
const themeStore = useThemeStore()

const range = computed(() => GLASS_RANGES[props.slider])
const value = computed(() => themeStore[props.slider])
const valueLabel = computed(() =>
  t(range.value.unit === '%' ? 'settings.appearance.theme.glass.percentValue' : 'settings.appearance.theme.glass.pixelValue', {
    value: formatNumber(value.value),
  }),
)

function handleInput(event: Event) {
  themeStore.setGlassSetting(props.slider, Number((event.target as HTMLInputElement).value))
}
</script>

<template>
  <div class="flex items-center gap-2">
    <input
      :value="value"
      type="range"
      :min="range.min"
      :max="range.max"
      step="1"
      class="w-full accent-primary cursor-pointer"
      :aria-label="t(range.labelKey)"
      :aria-valuetext="valueLabel"
      :data-glass-slider="slider"
      @input="handleInput"
    />
    <span class="w-11 shrink-0 text-right text-[13px] tabular-nums text-muted-foreground">{{ valueLabel }}</span>
  </div>
</template>
