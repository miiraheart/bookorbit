<script setup lang="ts">
import { computed } from 'vue'
import type { CustomReaderTheme } from '@bookorbit/types'
import { allBuiltInThemes, type Theme } from '../../epub/constants/themes'
import { customThemeToTheme } from '../lib/custom-themes'
import { useComfortI18n } from '../i18n'

const props = defineProps<{ themeName: string; isDark: boolean; customThemes: readonly CustomReaderTheme[] }>()
const emit = defineEmits<{ select: [patch: { themeName: string; isDark?: boolean }] }>()

const { t } = useComfortI18n()

const choices = computed<Theme[]>(() => [...allBuiltInThemes, ...props.customThemes.map(customThemeToTheme)])

function label(theme: Theme): string {
  return theme.label ?? t(theme.labelKey)
}

/** A dark-only palette flips the reader to dark, so images and the page chrome match it. */
function select(theme: Theme) {
  emit('select', theme.forceDark ? { themeName: theme.name, isDark: true } : { themeName: theme.name })
}

const cardClass =
  'group rounded-lg transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55 focus-visible:ring-offset-1 focus-visible:ring-offset-card'
</script>

<template>
  <div class="grid grid-cols-4 gap-x-2 gap-y-1.5">
    <button
      v-for="theme in choices"
      :key="theme.name"
      type="button"
      :class="cardClass"
      :aria-pressed="themeName === theme.name"
      :aria-label="label(theme)"
      :data-theme-name="theme.name"
      @click="select(theme)"
    >
      <span
        aria-hidden="true"
        class="relative flex h-9 w-full items-center justify-center overflow-hidden rounded-md font-serif text-[13px] ring-2 ring-offset-2 ring-offset-card transition-all"
        :class="themeName === theme.name ? 'ring-primary' : 'ring-transparent group-hover:ring-border'"
        :style="{ background: isDark ? theme.dark.bg : theme.light.bg, color: isDark ? theme.dark.fg : theme.light.fg }"
      >
        <span class="absolute inset-x-0 top-0 h-[3px]" :style="{ background: isDark ? theme.dark.link : theme.light.link }" />
        Aa
      </span>
      <span
        class="mt-0.5 block truncate text-center text-[10px] leading-tight"
        :class="themeName === theme.name ? 'text-foreground' : 'text-muted-foreground'"
      >
        {{ label(theme) }}
      </span>
    </button>
  </div>
</template>
