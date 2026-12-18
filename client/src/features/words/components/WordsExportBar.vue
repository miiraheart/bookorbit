<script setup lang="ts">
import { ref } from 'vue'
import type { RouteLocationRaw } from 'vue-router'
import { toast } from 'vue-sonner'
import { FileSpreadsheet, Printer } from '@lucide/vue'
import type { WordExportScope } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import { wordsApi } from '../api/words.api'
import { useWordsI18n } from '../i18n'

const props = defineProps<{ scope: WordExportScope; id?: number; sheetRoute?: RouteLocationRaw | null }>()
const { wt } = useWordsI18n()
const busy = ref(false)

async function handleCsv() {
  busy.value = true
  try {
    const blob = await wordsApi.blob(wordsApi.csvPath(props.scope, props.id))
    if (!blob) throw new Error(wt('export.failed'))
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'bookorbit-words.csv'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : wt('export.failed'))
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="flex flex-wrap items-center gap-2" data-testid="words-export">
    <span class="text-xs font-medium text-muted-foreground">{{ wt('export.title') }}</span>
    <Button variant="outline" size="sm" :disabled="busy" data-testid="words-export-csv" @click="handleCsv">
      <FileSpreadsheet :size="15" />{{ busy ? wt('export.exporting') : wt('export.csv') }}
    </Button>
    <Button v-if="sheetRoute" variant="outline" size="sm" as-child data-testid="words-export-sheet">
      <RouterLink :to="sheetRoute"><Printer :size="15" />{{ wt('export.sheet') }}</RouterLink>
    </Button>
  </div>
</template>
