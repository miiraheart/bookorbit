<script setup lang="ts">
import type { DialogContentEmits, DialogContentProps } from 'reka-ui'
import type { HTMLAttributes } from 'vue'
import { computed } from 'vue'
import { reactiveOmit } from '@vueuse/core'
import { DialogContent, DialogOverlay, DialogPortal, useForwardPropsEmits } from 'reka-ui'
import { cn } from '@/lib/utils'

interface DialogPanelProps extends DialogContentProps {
  /** Size, padding and layout of the panel; its frame and paint come from the dialog role variables. */
  class?: HTMLAttributes['class']
  /** Stacking: base sits over the page, raised over sheets, top over everything else (readers, players). */
  layer?: 'base' | 'raised' | 'top'
  /** sheet-on-phone rises from the bottom edge below the md breakpoint and centres from md up. */
  placement?: 'center' | 'sheet-on-phone'
}

defineOptions({
  inheritAttrs: false,
})

const props = withDefaults(defineProps<DialogPanelProps>(), {
  layer: 'top',
  placement: 'center',
})
const emits = defineEmits<DialogContentEmits>()

const forwarded = useForwardPropsEmits(reactiveOmit(props, 'class', 'layer', 'placement'), emits)

const LAYER_CLASS = { base: 'z-50', raised: 'z-[60]', top: 'z-[70]' } as const
const PLACEMENT_CLASS = {
  center: 'left-1/2 top-1/2 w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 rounded-(--overlay-dialog-radius)',
  'sheet-on-phone':
    'inset-x-0 bottom-0 rounded-t-2xl md:inset-x-auto md:top-1/2 md:bottom-auto md:left-1/2 md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-(--overlay-dialog-radius)',
} as const

const layerClass = computed(() => LAYER_CLASS[props.layer])
const panelClass = computed(() =>
  cn(
    'fixed border border-(--overlay-dialog-edge) bg-(--overlay-dialog-fill) shadow-(--overlay-dialog-shadow) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
    layerClass.value,
    PLACEMENT_CLASS[props.placement],
    props.class,
  ),
)
</script>

<template>
  <DialogPortal>
    <DialogOverlay :class="['fixed inset-0 bg-scrim', layerClass]" />
    <DialogContent v-bind="{ ...$attrs, ...forwarded }" :class="panelClass">
      <slot />
    </DialogContent>
  </DialogPortal>
</template>
