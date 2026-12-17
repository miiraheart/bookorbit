<script setup lang="ts">
import { Check } from '@lucide/vue'
import type { CompanionCut, CompanionSection } from '@bookorbit/types'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { useCompanionText } from '../composables/useCompanionText'

/**
 * Picks where she is: the last section she finished, or the whole book. Sections past her place come
 * from the server without titles, so they show by number only.
 */
const props = defineProps<{ open: boolean; sections: CompanionSection[]; cut: CompanionCut; saving: boolean }>()
const emit = defineEmits<{ 'update:open': [value: boolean]; pick: [s: number | 'whole'] }>()

const { ct, sectionName } = useCompanionText()

function handleOpenChange(value: boolean) {
  emit('update:open', value)
}

function handlePickWhole() {
  emit('pick', 'whole')
}

function handlePick(s: number) {
  emit('pick', s)
}

function isCurrent(s: number): boolean {
  return props.cut.kind === 'section' && props.cut.s === s
}
</script>

<template>
  <Sheet :open="open" @update:open="handleOpenChange">
    <SheetContent side="right" class="w-full gap-0 overflow-y-auto sm:max-w-md" data-testid="companion-position-sheet">
      <SheetHeader>
        <SheetTitle>{{ ct('position.sheetTitle') }}</SheetTitle>
        <SheetDescription>{{ ct('position.sheetHint') }}</SheetDescription>
      </SheetHeader>
      <ul class="flex flex-col gap-0.5 px-4 pb-6">
        <li v-for="section in sections" :key="section.s">
          <button
            type="button"
            class="flex w-full items-center justify-between gap-3 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-muted disabled:opacity-50"
            :class="isCurrent(section.s) ? 'font-medium text-foreground' : 'text-muted-foreground'"
            :disabled="saving"
            :data-testid="`companion-position-${section.s}`"
            @click="handlePick(section.s)"
          >
            <span class="min-w-0 truncate">{{ sectionName(sections, section.s) }}</span>
            <Check v-if="isCurrent(section.s)" class="size-4 shrink-0 text-primary" aria-hidden="true" />
          </button>
        </li>
        <li class="mt-2 border-t border-border pt-2">
          <button
            type="button"
            class="flex w-full items-center justify-between gap-3 rounded-md px-2 py-2 text-left text-sm font-medium transition-colors hover:bg-muted disabled:opacity-50"
            :disabled="saving"
            data-testid="companion-position-whole"
            @click="handlePickWhole"
          >
            {{ ct('position.wholeOption') }}
            <Check v-if="cut.kind === 'whole'" class="size-4 shrink-0 text-primary" aria-hidden="true" />
          </button>
        </li>
      </ul>
    </SheetContent>
  </Sheet>
</template>
