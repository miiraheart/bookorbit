<script setup lang="ts">
import { useId } from 'vue'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'

defineProps<{ modelValue: boolean; label: string; hint?: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>()

const switchId = useId()
const labelId = useId()
const hintId = useId()

function handleUpdate(value: boolean) {
  emit('update:modelValue', value)
}
</script>

<template>
  <label :for="switchId" class="flex min-h-11 cursor-pointer items-center justify-between gap-3" data-testid="comfort-toggle-row">
    <span class="min-w-0">
      <span :id="labelId" class="block text-[13px] font-medium text-foreground">{{ label }}</span>
      <span v-if="hint" :id="hintId" class="mt-0.5 block text-xs leading-snug text-muted-foreground">{{ hint }}</span>
    </span>
    <ToggleSwitch
      :id="switchId"
      :model-value="modelValue"
      tap-target
      :aria-labelledby="labelId"
      :aria-describedby="hint ? hintId : undefined"
      @update:model-value="handleUpdate"
    />
  </label>
</template>
