<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { Printer } from '@lucide/vue'
import type { Word, WordSession } from '@bookorbit/types'
import { wordsApi } from '../api/words.api'
import { useWordsI18n } from '../i18n'

const { wt, d } = useWordsI18n()
const route = useRoute()
const id = Number(route.params.id)
const session = ref<WordSession | null>(null)
const words = ref<Word[]>([])

onMounted(async () => {
  const [sessions, list] = await Promise.all([wordsApi.sessions(), wordsApi.list({ sessionId: id, pageSize: 200 })])
  session.value = sessions.find((s) => s.id === id) ?? null
  words.value = [...list.items].sort((a, b) => a.lemma.localeCompare(b.lemma, 'fr'))
})

const title = computed(() => session.value?.title ?? '')

function printSheet() {
  window.print()
}

/** The sentence met during this lesson, else the first one saved. */
function sentenceOf(word: Word): string {
  return (word.occurrences.find((o) => o.sessionId === id) ?? word.occurrences[0])?.sentence ?? ''
}
</script>

<template>
  <div class="lesson-sheet mx-auto max-w-3xl px-4 py-6 text-foreground" data-testid="lesson-sheet">
    <div class="mb-4 flex items-start justify-between gap-3 print:mb-2">
      <div>
        <h1 class="text-xl font-semibold">{{ wt('export.sheetTitle', { title }) }}</h1>
        <p v-if="session" class="text-sm text-muted-foreground">{{ d(new Date(session.startedAt), { dateStyle: 'full' }) }}</p>
      </div>
      <button type="button" class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-sm hover:bg-muted print:hidden" @click="printSheet">
        <Printer :size="15" />{{ wt('export.print') }}
      </button>
    </div>
    <table class="w-full border-collapse text-sm">
      <thead>
        <tr class="border-b border-border text-left">
          <th class="py-2 pr-3 font-semibold">{{ wt('export.sheetWord') }}</th>
          <th class="py-2 pr-3 font-semibold">{{ wt('export.sheetMeaning') }}</th>
          <th class="py-2 font-semibold">{{ wt('export.sheetSentence') }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="word in words" :key="word.id" class="break-inside-avoid border-b border-border align-top">
          <td class="py-2 pr-3 font-medium" lang="fr">{{ word.lemma }}</td>
          <td class="py-2 pr-3">
            {{ word.translations.join(', ') }}
            <p v-if="word.definition" lang="fr" class="mt-1 text-xs text-muted-foreground">{{ word.definition }}</p>
            <p v-if="word.notes" class="mt-1 text-xs text-muted-foreground">{{ word.notes }}</p>
          </td>
          <td class="py-2 italic" lang="fr">{{ sentenceOf(word) }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
@media print {
  .lesson-sheet {
    max-width: none;
    color: #000;
  }
}
</style>
