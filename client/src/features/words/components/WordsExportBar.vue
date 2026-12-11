<script setup lang="ts">
import { ref } from 'vue'
import { toast } from 'vue-sonner'
import { Download, FileSpreadsheet, Printer, Send } from '@lucide/vue'
import type { WordExportScope } from '@bookorbit/types'
import { wordsApi } from '../api/words.api'
import { useAnki } from '../composables/useAnki'
import { useWordsI18n } from '../i18n'

const props = defineProps<{ scope: WordExportScope; id?: number; wordIds: number[]; sheetRoute?: object | null }>()
const { wt } = useWordsI18n()
const anki = useAnki()
const busy = ref<string | null>(null)

async function download(format: 'apkg' | 'csv') {
  busy.value = format
  try {
    const blob = await wordsApi.blob(wordsApi.exportPath(format, props.scope, props.id, format === 'apkg' ? anki.prefs.value.deck : undefined))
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

async function sendToAnki() {
  busy.value = 'anki'
  const outcome = await anki.send(props.wordIds)
  busy.value = null
  if (outcome.failure) toast.error(wt('anki.sendFailed', { reason: wt(`anki.failure.${outcome.failure}`, { message: outcome.message ?? '' }) }))
  else toast.success(wt('anki.sent', { count: outcome.sent }))
}

const button = 'inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-sm text-foreground hover:bg-muted disabled:opacity-50'
</script>

<template>
  <div class="flex flex-wrap items-center gap-2" data-testid="words-export">
    <span class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{{ wt('export.title') }}</span>
    <button type="button" :class="button" :disabled="busy !== null" @click="download('apkg')"><Download :size="15" />{{ wt('export.apkg') }}</button>
    <button type="button" :class="button" :disabled="busy !== null" @click="download('csv')"><FileSpreadsheet :size="15" />{{ wt('export.csv') }}</button>
    <button v-if="!anki.unsupported.value" type="button" :class="button" :disabled="busy !== null || wordIds.length === 0" @click="sendToAnki"><Send :size="15" />{{ wt('export.sendToAnki') }}</button>
    <router-link v-if="sheetRoute" :to="sheetRoute" :class="button"><Printer :size="15" />{{ wt('export.sheet') }}</router-link>
    <span v-if="busy" class="text-xs text-muted-foreground">{{ wt('export.exporting') }}</span>
  </div>
</template>
