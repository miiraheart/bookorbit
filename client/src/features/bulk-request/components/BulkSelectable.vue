<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { Check } from '@lucide/vue'
import { BULK_REQUEST_MESSAGE_ROOT } from '../i18n'

/**
 * A card that can be picked. In select mode a button covers the whole card, so a click picks it
 * instead of opening it, with a checkbox in the corner.
 */
defineProps<{ selecting: boolean; selected: boolean; title: string }>()
const emit = defineEmits<{ toggle: [] }>()
const { t } = useI18n()

function handleToggle() {
  emit('toggle')
}
</script>

<template>
  <div class="relative min-w-0">
    <div class="h-full min-w-0" :inert="selecting || undefined" data-testid="bulk-selectable-content"><slot /></div>
    <button
      v-if="selecting"
      type="button"
      role="checkbox"
      :aria-checked="selected"
      :aria-label="t(`${BULK_REQUEST_MESSAGE_ROOT}.selectBook`, { title })"
      class="absolute inset-0 z-10 rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      :class="selected ? 'bg-primary/10 ring-2 ring-primary' : 'hover:bg-muted/50'"
      data-testid="bulk-selectable"
      @click.stop.prevent="handleToggle"
    >
      <span
        class="absolute top-1.5 left-1.5 flex size-5 items-center justify-center rounded-md border shadow-sm"
        :class="selected ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background/90'"
        aria-hidden="true"
      >
        <Check v-if="selected" class="size-3.5" />
      </span>
    </button>
  </div>
</template>
