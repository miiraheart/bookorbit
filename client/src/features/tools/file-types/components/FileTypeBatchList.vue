<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { Loader2, Undo2 } from '@lucide/vue'
import type { BookFileExtensionBatch } from '@bookorbit/types'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import PathDiffLine from '@/features/tools/bulk-rename/components/PathDiffLine.vue'
import { formatDateTime } from '@/i18n/formatters'

defineProps<{ batches: BookFileExtensionBatch[]; undoingBatchId: string | null; disabled: boolean }>()
const emit = defineEmits<{ undo: [batchId: string] }>()

const { t } = useI18n()

function batchTitle(batch: BookFileExtensionBatch): string {
  return t('tools.fileTypes.history.batch', {
    date: formatDateTime(new Date(batch.createdAt)),
    who: batch.requestedBy ?? t('tools.fileTypes.history.someone'),
  })
}

function handleUndo(batchId: string): void {
  emit('undo', batchId)
}
</script>

<template>
  <section class="space-y-3" :aria-label="t('tools.fileTypes.history.title')">
    <div class="space-y-1">
      <h2 class="text-sm font-semibold text-foreground">{{ t('tools.fileTypes.history.title') }}</h2>
      <p class="text-xs text-muted-foreground">{{ t('tools.fileTypes.history.hint') }}</p>
    </div>
    <article v-for="batch in batches" :key="batch.batchId" class="rounded-lg border border-border bg-card" :data-batch-id="batch.batchId">
      <header class="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <div class="min-w-0 space-y-0.5">
          <p class="text-sm font-medium text-foreground">
            {{ batchTitle(batch) }}
          </p>
          <p class="text-xs text-muted-foreground">{{ t('tools.fileTypes.history.counts', { renamed: batch.renamed, undone: batch.undone }) }}</p>
        </div>
        <Button v-if="batch.canUndo" variant="outline" size="sm" :disabled="disabled || undoingBatchId !== null" @click="handleUndo(batch.batchId)">
          <Loader2 v-if="undoingBatchId === batch.batchId" class="animate-spin" aria-hidden="true" />
          <Undo2 v-else aria-hidden="true" />
          {{ t('tools.fileTypes.history.undo') }}
        </Button>
      </header>
      <ul class="divide-y divide-border">
        <li v-for="record in batch.records" :key="record.id" class="flex items-start gap-3 px-4 py-2">
          <div class="min-w-0 flex-1 space-y-0.5">
            <p class="truncate text-xs font-medium text-foreground">{{ record.title ?? t('tools.fileTypes.untitled') }}</p>
            <PathDiffLine :from="record.oldRelPath" :to="record.newRelPath" class="block" />
            <p v-if="record.code" class="text-xs text-muted-foreground">{{ t(`tools.fileTypes.codes.${record.code}`) }}</p>
          </div>
          <Badge variant="outline" class="shrink-0">{{ t(`tools.fileTypes.recordStatus.${record.status}`) }}</Badge>
        </li>
      </ul>
    </article>
  </section>
</template>
