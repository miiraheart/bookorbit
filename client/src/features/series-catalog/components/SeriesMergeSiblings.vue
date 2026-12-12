<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import type { SeriesTimeline } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { errorMessage } from '@/lib/api-json'
import { mergeLibrarySeries } from '../api/seriesCatalog.api'
import { SERIES_CATALOG_MESSAGE_ROOT } from '../i18n'

/**
 * Other library series that are this same Hardcover series: My series already shows them as one;
 * merging them in the library is her choice, on two taps.
 */
const props = defineProps<{ timeline: SeriesTimeline }>()
const emit = defineEmits<{ merged: [] }>()
const { t } = useI18n()
function st(key: string, params: Record<string, unknown> = {}): string {
  return t(`${SERIES_CATALOG_MESSAGE_ROOT}.${key}`, params)
}
const { hasPermission } = usePermissions()
const confirming = ref(false)
const busy = ref(false)

async function handleMerge() {
  busy.value = true
  try {
    await mergeLibrarySeries(
      props.timeline.seriesId,
      props.timeline.siblings.map((sibling) => sibling.id),
    )
    toast.success(st('fix.merged'))
    emit('merged')
  } catch (reason) {
    toast.error(errorMessage(reason, `${SERIES_CATALOG_MESSAGE_ROOT}.saveFailed`))
  } finally {
    busy.value = false
    confirming.value = false
  }
}
</script>

<template>
  <section class="space-y-2 border-t border-border p-4 text-sm" data-testid="series-merge-siblings">
    <p class="font-medium">{{ st('fix.siblingsTitle') }}</p>
    <ul class="list-disc ps-5 text-muted-foreground">
      <li v-for="sibling in timeline.siblings" :key="sibling.id">{{ sibling.name }}</li>
    </ul>
    <p class="text-xs text-muted-foreground">{{ st('fix.siblingsHint') }}</p>
    <template v-if="hasPermission('library_edit_metadata')">
      <div v-if="confirming" class="flex flex-wrap gap-2">
        <Button size="sm" :disabled="busy" data-testid="series-merge-confirm" @click="handleMerge">{{ st('fix.mergeConfirm', { series: timeline.name }) }}</Button>
        <Button size="sm" variant="ghost" :disabled="busy" @click="confirming = false">{{ st('mySeries.backfill.cancel') }}</Button>
      </div>
      <Button v-else size="sm" variant="outline" data-testid="series-merge" @click="confirming = true">{{ st('fix.merge') }}</Button>
    </template>
  </section>
</template>
