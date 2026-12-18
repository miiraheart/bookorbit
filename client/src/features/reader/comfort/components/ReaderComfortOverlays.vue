<script setup lang="ts">
import { computed } from 'vue'
import { LocateFixed } from '@lucide/vue'
import type { RulerBand } from '../composables/useReadingAids'
import { useComfortI18n } from '../i18n'

const props = defineProps<{ band: RulerBand | null; pageBg: string; pageFg: string; showBackToNarration: boolean }>()
const emit = defineEmits<{ backToNarration: [] }>()

const { ct } = useComfortI18n()

/** The page colour laid over the text outside the band, so the dimming matches every theme. */
const shade = computed(() => `color-mix(in srgb, ${props.pageBg} 72%, transparent)`)

function handleBackToNarration() {
  emit('backToNarration')
}
</script>

<template>
  <div
    v-if="band"
    class="pointer-events-none absolute inset-0 z-[35] overflow-hidden"
    :style="{ color: pageFg }"
    data-testid="reading-ruler"
    aria-hidden="true"
  >
    <template v-if="band.vertical">
      <div
        class="absolute inset-y-0 left-0"
        data-testid="reading-ruler-before"
        :style="{ width: `${Math.max(0, band.left)}px`, background: shade }"
      />
      <div
        class="absolute top-0"
        data-testid="reading-ruler-above"
        :style="{ left: `${band.left}px`, width: `${band.width}px`, height: `${Math.max(0, band.top)}px`, background: shade }"
      />
      <div
        class="absolute border-x border-current/20"
        data-testid="reading-ruler-band"
        :style="{
          top: `${band.top}px`,
          left: `${band.left}px`,
          width: `${band.width}px`,
          height: `${band.height}px`,
          boxShadow: '0 0 0 1px color-mix(in srgb, currentColor 12%, transparent)',
        }"
      />
      <div
        class="absolute bottom-0"
        data-testid="reading-ruler-below"
        :style="{ left: `${band.left}px`, width: `${band.width}px`, top: `${band.top + band.height}px`, background: shade }"
      />
      <div class="absolute inset-y-0 right-0" data-testid="reading-ruler-after" :style="{ left: `${band.left + band.width}px`, background: shade }" />
    </template>
    <template v-else>
      <div class="absolute inset-x-0 top-0" data-testid="reading-ruler-above" :style="{ height: `${Math.max(0, band.top)}px`, background: shade }" />
      <div
        class="absolute left-0"
        data-testid="reading-ruler-before"
        :style="{ top: `${band.top}px`, height: `${band.height}px`, width: `${Math.max(0, band.left)}px`, background: shade }"
      />
      <div
        class="absolute border-y border-current/20"
        data-testid="reading-ruler-band"
        :style="{
          top: `${band.top}px`,
          left: `${band.left}px`,
          width: `${band.width}px`,
          height: `${band.height}px`,
          boxShadow: '0 0 0 1px color-mix(in srgb, currentColor 12%, transparent)',
        }"
      />
      <div
        class="absolute right-0"
        data-testid="reading-ruler-after"
        :style="{ top: `${band.top}px`, height: `${band.height}px`, left: `${band.left + band.width}px`, background: shade }"
      />
      <div class="absolute inset-x-0 bottom-0" data-testid="reading-ruler-below" :style="{ top: `${band.top + band.height}px`, background: shade }" />
    </template>
  </div>
  <Transition name="back-fade">
    <button
      v-if="showBackToNarration"
      type="button"
      class="absolute bottom-28 left-1/2 z-[46] flex -translate-x-1/2 items-center gap-2 rounded-full bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-lg hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55 focus-visible:ring-offset-2"
      data-testid="back-to-narration"
      @click="handleBackToNarration"
    >
      <LocateFixed :size="16" aria-hidden="true" />
      {{ ct('readAlong.backToNarration') }}
    </button>
  </Transition>
</template>

<style scoped>
.back-fade-enter-active,
.back-fade-leave-active {
  transition: opacity 0.2s ease;
}
.back-fade-enter-from,
.back-fade-leave-to {
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .back-fade-enter-active,
  .back-fade-leave-active {
    transition: none;
  }
}
</style>
