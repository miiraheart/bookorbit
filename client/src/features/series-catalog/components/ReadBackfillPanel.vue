<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { Loader2 } from '@lucide/vue'
import type { ReadBackfillReport, ReadSyncState } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { formatDate } from '@/i18n/formatters'
import { errorMessage } from '@/lib/api-json'
import { fetchReadSync, runReadBackfill } from '../api/seriesCatalog.api'
import { SERIES_CATALOG_MESSAGE_ROOT } from '../i18n'

/** Her Goodreads "read" and "currently reading" shelves onto the library: checked first, then applied. */
const emit = defineEmits<{ applied: [] }>()
const { t } = useI18n()
function st(key: string, params: Record<string, unknown> = {}): string {
  return t(`${SERIES_CATALOG_MESSAGE_ROOT}.${key}`, params)
}
const open = ref(false)
const busy = ref(false)
const report = ref<ReadBackfillReport | null>(null)
const confirming = ref(false)
const sync = ref<ReadSyncState | null>(null)

async function run(dryRun: boolean) {
  busy.value = true
  try {
    const result = await runReadBackfill(dryRun)
    if (dryRun) report.value = result
    else {
      toast.success(st('mySeries.backfill.done', { count: result.changes.length }))
      void loadSync()
      open.value = false
      report.value = null
      confirming.value = false
      emit('applied')
    }
  } catch (reason) {
    toast.error(errorMessage(reason, `${SERIES_CATALOG_MESSAGE_ROOT}.backfillFailed`))
  } finally {
    busy.value = false
  }
}

async function loadSync() {
  try {
    sync.value = await fetchReadSync()
  } catch {
    sync.value = null
  }
}

function handleOpen() {
  open.value = true
  confirming.value = false
  void loadSync()
  void run(true)
}
</script>

<template>
  <Button variant="outline" size="sm" data-testid="read-backfill-open" @click="handleOpen">{{ st('mySeries.backfill.action') }}</Button>
  <Sheet :open="open" @update:open="open = $event">
    <SheetContent side="right" class="w-full gap-0 overflow-y-auto p-0 sm:max-w-lg" data-testid="read-backfill-sheet">
      <SheetHeader class="border-b border-border p-4">
        <SheetTitle>{{ st('mySeries.backfill.title') }}</SheetTitle>
        <SheetDescription>{{ st('mySeries.backfill.description') }}</SheetDescription>
      </SheetHeader>
      <div class="space-y-3 p-4 text-sm">
        <p v-if="busy && !report" class="flex items-center gap-2 text-muted-foreground"><Loader2 class="size-4 animate-spin" aria-hidden="true" /></p>
        <template v-if="report">
          <p class="text-muted-foreground">{{ st('mySeries.backfill.summary', { matched: report.matched, unmatched: report.unmatched, unchanged: report.unchanged }) }}</p>
          <p v-if="report.changes.length === 0">{{ st('mySeries.backfill.none') }}</p>
          <ul v-else class="max-h-96 divide-y divide-border overflow-y-auto rounded-md border border-border">
            <li v-for="change in report.changes" :key="change.bookId" class="flex justify-between gap-2 px-2 py-1.5">
              <span class="min-w-0 truncate">{{ change.title }}</span>
              <span class="shrink-0 text-xs text-muted-foreground">{{ st(`mySeries.backfill.to.${change.to}`) }}</span>
            </li>
          </ul>
          <Button v-if="report.changes.length && !confirming" :disabled="busy" data-testid="read-backfill-apply" @click="confirming = true">
            {{ st('mySeries.backfill.apply', { count: report.changes.length }) }}
          </Button>
          <div v-if="confirming" class="space-y-2 rounded-md border border-warning/40 bg-warning/10 p-3" data-testid="read-backfill-confirm">
            <p>{{ st('mySeries.backfill.confirm', { count: report.changes.length }) }}</p>
            <div class="flex gap-2">
              <Button :disabled="busy" data-testid="read-backfill-confirm-apply" @click="run(false)">
                <Loader2 v-if="busy" class="size-4 animate-spin" aria-hidden="true" />
                {{ st('mySeries.backfill.confirmApply') }}
              </Button>
              <Button variant="ghost" :disabled="busy" @click="confirming = false">{{ st('mySeries.backfill.cancel') }}</Button>
            </div>
          </div>
        </template>
        <section v-if="sync && sync.changes.length" class="space-y-2 border-t border-border pt-3" data-testid="read-sync-log">
          <h3 class="font-medium">{{ st('mySeries.backfill.recent') }}</h3>
          <p v-if="sync.enabled === false" class="text-xs text-muted-foreground">{{ st('mySeries.backfill.syncOff') }}</p>
          <ul class="max-h-64 divide-y divide-border overflow-y-auto rounded-md border border-border">
            <li v-for="change in sync.changes" :key="`${change.bookId}-${change.at}`" class="flex justify-between gap-2 px-2 py-1.5">
              <span class="min-w-0 truncate">{{ change.title }}</span>
              <span class="shrink-0 text-xs text-muted-foreground">
                {{ st(`mySeries.backfill.to.${change.to}`) }} · {{ formatDate(new Date(change.at)) }}{{ change.origin === 'sync' ? ` · ${st('mySeries.backfill.automatic')}` : '' }}
              </span>
            </li>
          </ul>
        </section>
      </div>
    </SheetContent>
  </Sheet>
</template>
