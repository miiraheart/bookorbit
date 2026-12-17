<script setup lang="ts">
import type { CompanionSection, CompanionTie } from '@bookorbit/types'
import { useCompanionText } from '../composables/useCompanionText'

/** An entity's relations met so far, each with the section where the book first says so. */
const props = defineProps<{ bookId: number; ties: CompanionTie[]; sections: CompanionSection[] }>()

const { ct, tieLabel, sectionName } = useCompanionText()

function since(tie: CompanionTie): string {
  return ct('entity.since', {
    title: sectionName(props.sections, tie.s),
  })
}
</script>

<template>
  <p v-if="ties.length === 0" class="text-sm text-muted-foreground">{{ ct('entity.noRelations') }}</p>
  <ul v-else class="flex flex-col divide-y divide-border overflow-hidden rounded-xl border border-border bg-card" data-testid="companion-relations">
    <li v-for="tie in ties" :key="`${tie.type}-${tie.direction}-${tie.other.id}`" class="flex flex-wrap items-baseline gap-x-2 px-3.5 py-2.5">
      <span class="text-[12px] text-muted-foreground">{{ tieLabel(tie) }}</span>
      <RouterLink
        :to="{ name: 'book-constellation-entity', params: { bookId, entityId: tie.other.id } }"
        class="text-sm font-medium text-foreground underline-offset-2 hover:text-primary hover:underline"
      >
        {{ tie.other.name }}
      </RouterLink>
      <span class="ms-auto text-[11px] text-muted-foreground">{{ since(tie) }}</span>
    </li>
  </ul>
</template>
