<script setup lang="ts">
import { useId } from 'vue'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'

defineProps<{ modelValue: boolean; label: string; hint?: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>()

const labelId = useId()
const hintId = useId()
</script>

<template>
  <div class="flex items-center justify-between gap-3">
    <div class="min-w-0">
      <p :id="labelId" class="text-[13px] font-medium text-foreground">{{ label }}</p>
      <p v-if="hint" :id="hintId" class="mt-0.5 text-xs leading-snug text-muted-foreground">{{ hint }}</p>
    </div>
    <ToggleSwitch
      :model-value="modelValue"
      :aria-labelledby="labelId"
      :aria-describedby="hint ? hintId : undefined"
      @update:model-value="emit('update:modelValue', $event)"
    />
  </div>
</template>
