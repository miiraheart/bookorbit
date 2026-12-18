<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { Printer } from '@lucide/vue'
import type { Word, WordSession } from '@bookorbit/types'
import PageTitleRow from '@/components/page-header/PageTitleRow.vue'
import LoadErrorPanel from '@/components/LoadErrorPanel.vue'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { wordsApi } from '../api/words.api'
import { useWordsI18n } from '../i18n'

const PAGE = 200

const { wt, d } = useWordsI18n()
const route = useRoute()
const id = Number(route.params.id)
const session = ref<WordSession | null>(null)
const words = ref<Word[]>([])
const loading = ref(true)
const failed = ref(false)

/** Every word of the lesson, read a page at a time, in French alphabetical order. */
async function load() {
  loading.value = true
  failed.value = false
  try {
    const sessions = await wordsApi.sessions()
    session.value = sessions.find((s) => s.id === id) ?? null
    const all: Word[] = []
    for (let page = 1; ; page++) {
      const { items, total } = await wordsApi.list({ sessionId: id, page, pageSize: PAGE })
      all.push(...items)
      if (items.length < PAGE || all.length >= total) break
    }
    words.value = all.sort((a, b) => a.lemma.localeCompare(b.lemma, 'fr'))
  } catch {
    failed.value = true
  } finally {
    loading.value = false
  }
}

onMounted(load)

const title = computed(() => wt('export.sheetTitle', { title: session.value?.title ?? '' }))

function handlePrint() {
  window.print()
}

function handleRetry() {
  void load()
}

/** The sentence met during this lesson, else the first one saved. */
function sentenceOf(word: Word): string {
  return (word.occurrences.find((o) => o.sessionId === id) ?? word.occurrences[0])?.sentence ?? ''
}
</script>

<template>
  <div class="lesson-sheet mx-auto max-w-3xl px-4 py-6 text-foreground" data-testid="lesson-sheet">
    <PageTitleRow :title="title" class="mb-4 print:mb-2">
      <template #subtitle>
        <span v-if="session">{{ d(new Date(session.startedAt), { dateStyle: 'full' }) }}</span>
      </template>
      <template #actions>
        <Button variant="outline" size="sm" class="print:hidden" data-testid="lesson-sheet-print" @click="handlePrint">
          <Printer :size="15" />{{ wt('export.print') }}
        </Button>
      </template>
    </PageTitleRow>
    <LoadErrorPanel v-if="failed" :message="wt('page.loadFailed')" @retry="handleRetry" />
    <div v-else-if="loading" class="space-y-2" aria-hidden="true">
      <Skeleton v-for="n in 6" :key="n" class="h-10 w-full" />
    </div>
    <table v-else class="w-full border-collapse text-sm">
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
  }
}
</style>
