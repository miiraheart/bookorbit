<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import type { SeriesMatchCandidate } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { errorMessage } from '@/lib/api-json'
import { fetchSeriesMatches, resolveSeriesMatch } from '../api/seriesCatalog.api'
import { SERIES_CATALOG_MESSAGE_ROOT } from '../i18n'

/** Library books that may be volumes, below the bar for linking on their own: a person says yes or no. */
const props = defineProps<{ open: boolean; seriesId: number }>()
const emit = defineEmits<{ close: []; changed: [] }>()

const { t } = useI18n()
function st(key: string, params: Record<string, unknown> = {}): string {
  return t(`${SERIES_CATALOG_MESSAGE_ROOT}.${key}`, params)
}
const matches = ref<SeriesMatchCandidate[]>([])
const busyId = ref<number | null>(null)

watch(
  () => props.open,
  async (open) => {
    if (!open) return
    try {
      matches.value = await fetchSeriesMatches(props.seriesId)
    } catch (reason) {
      toast.error(errorMessage(reason, `${SERIES_CATALOG_MESSAGE_ROOT}.loadFailed`))
    }
  },
  { immediate: true },
)

async function handleResolve(match: SeriesMatchCandidate, accept: boolean) {
  busyId.value = match.id
  try {
    await resolveSeriesMatch(match.id, accept)
    matches.value = matches.value.filter((entry) => entry.id !== match.id)
    emit('changed')
  } catch (reason) {
    toast.error(errorMessage(reason, `${SERIES_CATALOG_MESSAGE_ROOT}.saveFailed`))
  } finally {
    busyId.value = null
  }
}

function handleOpenChange(open: boolean) {
  if (!open) emit('close')
}
</script>

<template>
  <Sheet :open="open" @update:open="handleOpenChange">
    <SheetContent side="right" class="w-full gap-0 overflow-y-auto p-0 sm:max-w-lg" data-testid="series-matches-dialog">
      <SheetHeader class="border-b border-border p-4">
        <SheetTitle>{{ st('matches.title') }}</SheetTitle>
        <SheetDescription>{{ st('matches.description') }}</SheetDescription>
      </SheetHeader>
      <p v-if="matches.length === 0" class="p-4 text-sm text-muted-foreground">{{ st('matches.none') }}</p>
      <ul v-else class="divide-y divide-border">
        <li v-for="match in matches" :key="match.id" class="space-y-2 p-4 text-sm" data-testid="series-match">
          <p>{{ st('matches.reason', { book: match.bookTitle, label: match.volumeLabel ?? '?', volume: match.volumeTitle, reason: match.reason }) }}</p>
          <div class="flex gap-2">
            <Button size="sm" :disabled="busyId === match.id" @click="handleResolve(match, true)">{{ st('matches.accept') }}</Button>
            <Button size="sm" variant="outline" :disabled="busyId === match.id" @click="handleResolve(match, false)">{{ st('matches.reject') }}</Button>
            <RouterLink :to="{ name: 'book-detail', params: { bookId: match.bookId } }" class="ms-auto self-center text-xs text-primary hover:underline">#{{ match.bookId }}</RouterLink>
          </div>
        </li>
      </ul>
    </SheetContent>
  </Sheet>
</template>
