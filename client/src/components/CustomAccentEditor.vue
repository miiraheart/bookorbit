<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { CUSTOM_ACCENT_LIMITS } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import { useThemeStore } from '@/stores/theme'
import {
  ACCENT_INK,
  ACCENT_PAGE_GROUNDS,
  customAccentHex,
  customAccentPaint,
  fillContrast,
  hexToCustomAccent,
  strengthenAccent,
  type AccentMode,
} from '@/lib/custom-accent'

/** Her own accent: every change applies at once, so the whole app is the preview. */
const themeStore = useThemeStore()
const { t } = useI18n()
const id = useId()

const color = computed(() => themeStore.customAccent)
const paint = computed(() => customAccentPaint(color.value))
const hex = computed(() => customAccentHex(color.value))
const faint = computed(() => fillContrast(color.value, 'light') < 3)

const typed = ref(hex.value)
const hexError = ref(false)
/** Spoken from a region that is always there: a region added along with its text is often not read. */
const announcement = computed(() =>
  [
    hexError.value ? t('settings.appearance.theme.accentColor.custom.hexError') : '',
    faint.value ? t('settings.appearance.theme.accentColor.custom.faint') : '',
  ]
    .filter(Boolean)
    .join(' '),
)
watch(hex, (value) => {
  typed.value = value
  hexError.value = false
})

function set(change: Partial<{ h: number; c: number; l: number }>) {
  themeStore.setCustomAccent({ ...color.value, ...change })
}

function readNumber(event: Event): number {
  return Number((event.target as HTMLInputElement).value)
}

function handleHue(event: Event) {
  set({ h: readNumber(event) })
}

function handleIntensity(event: Event) {
  set({ c: readNumber(event) })
}

function handleBrightness(event: Event) {
  set({ l: readNumber(event) })
}

function applyHex(value: string) {
  const next = hexToCustomAccent(value)
  hexError.value = next === null
  if (next) themeStore.setCustomAccent(next)
}

function handlePicked(event: Event) {
  applyHex((event.target as HTMLInputElement).value)
}

function handleTyped() {
  applyHex(typed.value)
}

function handleStronger() {
  themeStore.setCustomAccent(strengthenAccent(color.value))
}

const css = ({ l, c, h }: { l: number; c: number; h: number }) => `oklch(${l} ${c} ${h})`

/** Light and dark, side by side: her colour as a button and as a link on each mode's page. */
const previews = computed(() =>
  (['light', 'dark'] as AccentMode[]).map((mode) => ({
    mode,
    ground: ACCENT_PAGE_GROUNDS[mode][0],
    text: mode === 'light' ? ACCENT_INK.dark : ACCENT_INK.light,
    fill: css(paint.value[mode].primary),
    ink: ACCENT_INK[paint.value[mode].ink],
  })),
)

const fieldClass =
  'h-8 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
</script>

<template>
  <div class="space-y-3 rounded-lg border border-border p-3" data-custom-accent-editor>
    <p class="settings-label">{{ t('settings.appearance.theme.accentColor.custom.title') }}</p>

    <div class="space-y-2">
      <label :for="`${id}-hue`" class="block text-xs text-muted-foreground">{{ t('settings.appearance.theme.accentColor.custom.hue') }}</label>
      <input
        :id="`${id}-hue`"
        type="range"
        data-accent-control="hue"
        class="w-full cursor-pointer accent-primary"
        :min="CUSTOM_ACCENT_LIMITS.h.min"
        :max="CUSTOM_ACCENT_LIMITS.h.max - 1"
        step="1"
        :value="color.h"
        @input="handleHue"
      />
      <label :for="`${id}-intensity`" class="block text-xs text-muted-foreground">{{
        t('settings.appearance.theme.accentColor.custom.intensity')
      }}</label>
      <input
        :id="`${id}-intensity`"
        type="range"
        data-accent-control="intensity"
        class="w-full cursor-pointer accent-primary"
        min="0"
        :max="CUSTOM_ACCENT_LIMITS.c.max"
        step="0.005"
        :value="color.c"
        @input="handleIntensity"
      />
      <label :for="`${id}-brightness`" class="block text-xs text-muted-foreground">{{
        t('settings.appearance.theme.accentColor.custom.brightness')
      }}</label>
      <input
        :id="`${id}-brightness`"
        type="range"
        data-accent-control="brightness"
        class="w-full cursor-pointer accent-primary"
        :min="CUSTOM_ACCENT_LIMITS.l.min"
        :max="CUSTOM_ACCENT_LIMITS.l.max"
        step="0.01"
        :value="color.l"
        @input="handleBrightness"
      />
    </div>

    <div class="flex items-end gap-2">
      <label class="flex flex-col gap-1 text-xs text-muted-foreground">
        {{ t('settings.appearance.theme.accentColor.custom.pick') }}
        <input
          type="color"
          data-accent-control="picker"
          class="h-8 w-12 cursor-pointer rounded-md border border-border bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          :value="hex"
          @change="handlePicked"
        />
      </label>
      <label class="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted-foreground">
        {{ t('settings.appearance.theme.accentColor.custom.hex') }}
        <input
          v-model="typed"
          type="text"
          inputmode="text"
          autocomplete="off"
          spellcheck="false"
          maxlength="7"
          data-accent-control="hex"
          :class="fieldClass"
          :aria-invalid="hexError"
          :aria-describedby="hexError ? `${id}-hex-error` : undefined"
          @change="handleTyped"
        />
      </label>
    </div>
    <p v-if="hexError" :id="`${id}-hex-error`" data-accent-hex-error class="text-xs text-destructive">
      {{ t('settings.appearance.theme.accentColor.custom.hexError') }}
    </p>

    <div class="grid grid-cols-2 gap-2">
      <div
        v-for="preview in previews"
        :key="preview.mode"
        class="flex flex-col items-start gap-2 rounded-md border border-border p-2.5"
        :style="{ backgroundColor: preview.ground, color: preview.text }"
        :data-accent-preview="preview.mode"
      >
        <span class="text-[11px] font-medium">{{ t(`settings.appearance.theme.accentColor.custom.preview.${preview.mode}`) }}</span>
        <span class="rounded-md px-2.5 py-1 text-xs font-medium" :style="{ backgroundColor: preview.fill, color: preview.ink }">
          {{ t('settings.appearance.theme.accentColor.custom.preview.button') }}
        </span>
        <span class="text-xs font-medium underline" :style="{ color: preview.fill }">{{
          t('settings.appearance.theme.accentColor.custom.preview.link')
        }}</span>
      </div>
    </div>

    <p v-if="paint.adjusted" data-accent-adjusted class="text-xs text-muted-foreground">
      {{ t('settings.appearance.theme.accentColor.custom.adjusted') }}
    </p>
    <div v-if="faint" data-accent-faint class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <span class="min-w-0 flex-1">{{ t('settings.appearance.theme.accentColor.custom.faint') }}</span>
      <Button type="button" variant="outline" size="sm" @click="handleStronger">
        {{ t('settings.appearance.theme.accentColor.custom.stronger') }}
      </Button>
    </div>
    <p role="status" aria-live="polite" class="sr-only" data-accent-announce>{{ announcement }}</p>
  </div>
</template>
