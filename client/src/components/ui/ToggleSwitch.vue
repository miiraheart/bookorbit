<script setup lang="ts">
const props = defineProps<{ modelValue: boolean; disabled?: boolean }>()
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
    class="relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full p-0 transition-colors after:absolute after:left-1/2 after:top-1/2 after:size-11 after:-translate-x-1/2 after:-translate-y-1/2 after:content-[''] focus:outline-none focus:ring-2 focus:ring-primary/50 focus:ring-offset-2 motion-reduce:transition-none disabled:cursor-not-allowed disabled:opacity-50"
    :disabled="disabled"
    @click="handleToggle"
  >
    <!-- The ::after box takes taps in a 44 px square around the switch without changing its drawn size. -->
    <span
      data-switch-track
      class="pointer-events-none absolute inset-0 overflow-hidden rounded-full border-2 transition-colors motion-reduce:transition-none"
      :class="modelValue ? 'border-transparent bg-primary' : 'border-muted-foreground bg-background'"
    >
      <span
        class="absolute top-0 inline-block h-4 w-4 rounded-full shadow-sm transition-[inset-inline-start] motion-reduce:transition-none"
        :class="modelValue ? 'start-4 bg-background' : 'start-0 bg-muted-foreground'"
        style="transition-timing-function: cubic-bezier(0.34, 1.56, 0.64, 1)"
      />
    </span>
  </button>
</template>
