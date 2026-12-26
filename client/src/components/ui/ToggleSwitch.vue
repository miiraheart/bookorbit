<script setup lang="ts">
const props = defineProps<{
  modelValue: boolean
  disabled?: boolean
  /**
   * Takes taps in a 44 px square around the switch. Only in a row at least 44 px tall (`min-h-11`), so the
   * square never leaves its row: outside it, it takes taps meant for the control above or below.
   */
  tapTarget?: boolean
}>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>()

function handleToggle() {
  emit('update:modelValue', !props.modelValue)
}
</script>

<template>
  <button
    type="button"
    role="switch"
    :aria-checked="modelValue"
    class="relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full p-0 focus:outline-hidden focus:ring-2 focus:ring-primary/50 focus:ring-offset-2 motion-reduce:transition-none disabled:cursor-not-allowed disabled:opacity-50"
    :class="{ 'hit-target': tapTarget }"
    :disabled="disabled"
    @click="handleToggle"
  >
    <span
      data-switch-track
      class="pointer-events-none absolute inset-0 overflow-hidden rounded-full border-2 transition-colors motion-reduce:transition-none forced-colors:border-[CanvasText]"
      :class="modelValue ? 'border-transparent bg-primary' : 'border-muted-foreground bg-background'"
    >
      <span
        class="absolute top-0 inline-block h-4 w-4 rounded-full shadow-sm transition-[inset-inline-start,background-color] motion-reduce:transition-none forced-colors:bg-[CanvasText]"
        :class="modelValue ? 'start-4 bg-background' : 'start-0 bg-muted-foreground'"
        style="transition-timing-function: cubic-bezier(0.34, 1.56, 0.64, 1)"
      />
    </span>
  </button>
</template>
