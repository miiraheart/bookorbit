<script setup lang="ts">
import { computed } from 'vue'
import { ChevronRight, Sparkles } from '@lucide/vue'
import { useCompanionEntry } from '../composables/useCompanionEntry'
import { useCompanionText } from '../composables/useCompanionText'

/**
 * A book's link to its Constellations, the same on every surface that shows a book. It shows once a
 * guide is there, and before that only to someone who can build or import one.
 */
const props = defineProps<{
  bookId: number | null
  /** Only a link to Constellations that are there: for surfaces about a book that is not this library's own page. */
  linkOnly?: boolean
}>()
const emit = defineEmits<{ open: [] }>()

const { ct } = useCompanionText()
const { entry } = useCompanionEntry(() => props.bookId)

const line = computed(() => {
  const current = entry.value
  if (!current) return null
  switch (current.state) {
    case 'ready':
      if (current.cut.kind === 'none') return ct('entry.notSet')
      return current.cut.kind === 'whole' ? ct('entry.readyWhole') : ct('entry.ready')
    case 'no-guide':
      return ct('entry.noGuide')
    case 'building':
      return ct('entry.building')
    case 'preparing':
      return ct('entry.preparing')
    default:
      return null
  }
})

function handleOpen() {
  emit('open')
}

const shown = computed(() => {
  const current = entry.value
  if (!current || line.value === null) return false
  return current.state === 'ready' || (current.canManage && !props.linkOnly)
})
</script>

<template>
  <RouterLink
    v-if="shown && entry"
    :to="{ name: 'book-constellations', params: { bookId: entry.bookId } }"
    class="flex items-center gap-2.5 rounded-xl border border-border bg-card px-3.5 py-3 transition-colors hover:bg-muted"
    data-testid="companion-entry"
    @click="handleOpen"
  >
    <span
      class="flex size-[34px] shrink-0 items-center justify-center rounded-[10px] bg-primary/14 text-primary ring-1 ring-inset ring-primary/30"
      aria-hidden="true"
    >
      <Sparkles class="size-[17px]" />
    </span>
    <span class="min-w-0 flex-1">
      <span class="block text-sm font-semibold leading-tight tracking-tight text-foreground">{{ ct('entry.open') }}</span>
      <span class="mt-0.5 block text-[11.5px] leading-snug text-muted-foreground">{{ line }}</span>
    </span>
    <ChevronRight class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
  </RouterLink>
</template>
