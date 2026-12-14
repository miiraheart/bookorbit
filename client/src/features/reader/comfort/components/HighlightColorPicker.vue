<script setup lang="ts">
import { computed, useId } from 'vue'
import { isHexColor } from '@bookorbit/types'
import { useComfortI18n } from '../i18n'

const props = defineProps<{ modelValue: string | null }>()
const emit = defineEmits<{ 'update:modelValue': [value: string | null] }>()

const { ct } = useComfortI18n()
const inputId = useId()

/** Calm, high-visibility tints that read on light and dark pages alike. */
const SWATCHES = [
  { value: '#ffd54f', name: 'yellow' },
  { value: '#81d4fa', name: 'skyBlue' },
  { value: '#a5d6a7', name: 'mint' },
  { value: '#f48fb1', name: 'pink' },
  { value: '#ffab91', name: 'peach' },
  { value: '#ce93d8', name: 'lavender' },
] as const

const customColor = computed(() => (props.modelValue && !SWATCHES.some((swatch) => swatch.value === props.modelValue) ? props.modelValue : null))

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
        :key="swatch.value"
        type="button"
        class="size-8 rounded-full ring-2 ring-offset-2 ring-offset-card transition-all focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-foreground motion-reduce:transition-none"
        :class="modelValue === swatch.value ? 'ring-primary' : 'ring-transparent hover:ring-border'"
        :style="{ background: swatch.value }"
        :aria-pressed="modelValue === swatch.value"
        :aria-label="ct(`readAlong.swatches.${swatch.name}`)"
        @click="emit('update:modelValue', swatch.value)"
      />
      <label
        :for="inputId"
        class="relative flex size-8 cursor-pointer items-center justify-center overflow-hidden rounded-full text-xs text-muted-foreground ring-offset-2 ring-offset-card focus-within:outline-2 focus-within:outline-offset-4 focus-within:outline-foreground"
        :class="customColor ? 'ring-2 ring-primary' : 'border border-dashed border-border hover:bg-muted'"
        :style="customColor ? { background: customColor } : undefined"
        :title="ct('readAlong.highlightCustomColor')"
        :data-selected="customColor ? 'true' : undefined"
        data-testid="highlight-custom"
      >
        <span v-if="!customColor" aria-hidden="true">+</span>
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
