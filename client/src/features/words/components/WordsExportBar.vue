<script setup lang="ts">
import { ref } from 'vue'
import type { RouteLocationRaw } from 'vue-router'
import { toast } from 'vue-sonner'
import { Download, FileSpreadsheet, Printer, Send } from '@lucide/vue'
import type { WordExportScope } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import { wordsApi } from '../api/words.api'
import { ankiDeckName, useAnki } from '../composables/useAnki'
import { useWordsI18n } from '../i18n'

type Format = 'apkg' | 'csv' | 'anki'

const props = defineProps<{ scope: WordExportScope; id?: number; sheetRoute?: RouteLocationRaw | null }>()
const { wt } = useWordsI18n()
const busy = ref<Format | null>(null)
const anki = useAnki()
const sentSoFar = ref(0)

async function download(format: Exclude<Format, 'anki'>) {
  busy.value = format
  try {
    const path =
      format === 'apkg' ? wordsApi.apkgPath(props.scope, props.id, ankiDeckName(anki.prefs.value.deck)) : wordsApi.csvPath(props.scope, props.id)
    const blob = await wordsApi.blob(path)
    if (!blob) throw new Error(wt('export.failed'))
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `bookorbit-words.${format}`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : wt('export.failed'))
  } finally {
    busy.value = null
  }
}

function handleApkg() {
  void download('apkg')
}

function handleCsv() {
  void download('csv')
}

function handleAnkiProgress(sent: number) {
  sentSoFar.value = sent
}

async function handleSendToAnki() {
  busy.value = 'anki'
  sentSoFar.value = 0
  try {
    const outcome = await anki.send({ scope: props.scope, id: props.id }, handleAnkiProgress)
    if (outcome.failure) {
      toast.error(wt('anki.sendFailed', { reason: wt(`anki.failure.${outcome.failure}`, { message: outcome.message ?? '' }) }))
    } else {
      toast.success(wt('anki.sent', { count: outcome.sent }))
    }
  } finally {
    busy.value = null
  }
}
</script>

<template>
  <div class="flex flex-wrap items-center gap-2" data-testid="words-export">
    <span class="text-xs font-medium text-muted-foreground">{{ wt('export.title') }}</span>
    <Button variant="outline" size="sm" :disabled="busy !== null" data-testid="words-export-apkg" @click="handleApkg">
      <Download :size="15" />{{ busy === 'apkg' ? wt('export.exporting') : wt('export.apkg') }}
    </Button>
    <Button variant="outline" size="sm" :disabled="busy !== null" data-testid="words-export-csv" @click="handleCsv">
      <FileSpreadsheet :size="15" />{{ busy === 'csv' ? wt('export.exporting') : wt('export.csv') }}
    </Button>
    <Button
      v-if="!anki.unsupported.value"
      variant="outline"
      size="sm"
      :disabled="busy !== null"
      data-testid="words-send-anki"
      @click="handleSendToAnki"
    >
      <Send :size="15" />{{ busy === 'anki' ? wt('anki.sending', { count: sentSoFar }) : wt('anki.sendToAnki') }}
    </Button>
    <Button v-if="sheetRoute" variant="outline" size="sm" as-child data-testid="words-export-sheet">
      <RouterLink :to="sheetRoute"><Printer :size="15" />{{ wt('export.sheet') }}</RouterLink>
    </Button>
  </div>
</template>
