<script setup lang="ts">
import { useId } from 'vue'
import { isHexColor } from '@bookorbit/types'
import { useComfortI18n } from '../i18n'

defineProps<{ modelValue: string | null }>()
const emit = defineEmits<{ 'update:modelValue': [value: string | null] }>()

const { ct } = useComfortI18n()
const inputId = useId()

/** Calm, high-visibility tints that read on light and dark pages alike. */
const SWATCHES = ['#ffd54f', '#81d4fa', '#a5d6a7', '#f48fb1', '#ffab91', '#ce93d8'] as const

function onPick(event: Event) {
  const value = (event.target as HTMLInputElement).value.toLowerCase()
  if (isHexColor(value)) emit('update:modelValue', value)
}

function handleThemeColor() {
  emit('update:modelValue', null)
}
</script>

<template>
  <div>
    <p class="mb-2 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{{ ct('readAlong.highlightColor') }}</p>
    <div class="flex flex-wrap items-center gap-2" role="group" :aria-label="ct('readAlong.highlightColor')">
      <button
        type="button"
        class="h-8 rounded-full border px-3 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55"
        :class="modelValue === null ? 'border-primary bg-primary text-primary-foreground' : 'border-border text-foreground hover:bg-muted'"
        :aria-pressed="modelValue === null"
        @click="handleThemeColor"
      >
        {{ ct('readAlong.highlightThemeColor') }}
      </button>
      <button
        v-for="swatch in SWATCHES"
        :key="swatch"
        type="button"
        class="size-8 rounded-full ring-2 ring-offset-2 ring-offset-card transition-all focus-visible:outline-none focus-visible:ring-primary"
        :class="modelValue === swatch ? 'ring-primary' : 'ring-transparent hover:ring-border'"
        :style="{ background: swatch }"
        :aria-pressed="modelValue === swatch"
        :aria-label="swatch"
        @click="emit('update:modelValue', swatch)"
      />
      <label
        :for="inputId"
        class="relative flex size-8 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-dashed border-border text-xs text-muted-foreground hover:bg-muted"
        :title="ct('readAlong.highlightCustomColor')"
      >
        <span aria-hidden="true">+</span>
        <input
          :id="inputId"
          type="color"
          class="absolute inset-0 cursor-pointer opacity-0"
          :value="modelValue ?? '#ffd54f'"
          :aria-label="ct('readAlong.highlightCustomColor')"
          @change="onPick"
        />
      </label>
    </div>
  </div>
</template>
