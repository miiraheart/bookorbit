<script setup lang="ts">
import { computed } from 'vue'
import type { CompanionState } from '@bookorbit/types'
import EmptyState from '@/components/EmptyState.vue'
import { useCompanionText } from '../composables/useCompanionText'

/** What the page says when a book has no Constellations to show yet, and what can be done about it. */
const props = defineProps<{ bookId: number; state: Exclude<CompanionState, 'ready'>; canManage: boolean }>()

const { ct } = useCompanionText()

const shown = computed(() => {
  switch (props.state) {
    case 'no-guide':
      return { icon: 'Sparkles', title: ct('states.noGuide'), hint: props.canManage ? ct('states.noGuideManage') : ct('states.noGuideHint') }
    case 'building':
      return { icon: 'Hourglass', title: ct('states.building'), hint: ct('states.buildingHint') }
    case 'preparing':
      return { icon: 'FileSearch', title: ct('states.preparing'), hint: ct('states.preparingHint') }
    case 'audio-only':
      return { icon: 'Headphones', title: ct('states.audioOnly'), hint: ct('states.audioOnlyHint') }
    case 'no-text':
      return { icon: 'FileX', title: ct('states.noText'), hint: ct('states.noTextHint') }
  }
  return null
})
</script>

<template>
  <EmptyState v-if="shown" :icon="shown.icon" :title="shown.title" :hint="shown.hint" :data-testid="`companion-state-${state}`">
    <template #actions>
      <RouterLink
        :to="{ name: 'book-detail', params: { bookId }, query: { tab: 'details' } }"
        class="inline-flex h-9 items-center justify-center rounded-md border border-input bg-background px-4 text-sm font-medium transition-colors hover:bg-muted"
      >
        {{ ct('states.openBook') }}
      </RouterLink>
    </template>
  </EmptyState>
</template>
