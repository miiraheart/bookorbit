<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { BookA, Loader2 } from '@lucide/vue'
import type { BookLevelsWordList } from '@bookorbit/types'
import JobStatusBadge from '@/features/jobs/components/JobStatusBadge.vue'
import { errorMessage } from '@/lib/api-json'
import { fetchBookLevelsWordList, importBookLevelsWordList } from '../api/discover.api'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'

/**
 * Settings > Discover, for an admin: the French word list the reading levels are measured with, the run that
 * imports it and measures the French books (on the Jobs page), and the attribution its licence asks for.
 */
const POLL_MS = 2000

const { t, locale } = useI18n()
const dt = (key: string, params: Record<string, unknown> = {}) => t(`${DISCOVER_MESSAGE_ROOT}.levels.wordList.${key}`, params)

const state = ref<BookLevelsWordList | null>(null)
const asking = ref(false)
let timer: ReturnType<typeof setTimeout> | null = null

const busy = computed(() => state.value?.lastRun?.status === 'queued' || state.value?.lastRun?.status === 'running')

const current = computed(() => {
  const lexicon = state.value?.lexicon
  if (!lexicon) return dt('none')
  const number = new Intl.NumberFormat(locale.value)
  return dt('current', {
    name: lexicon.name,
    forms: number.format(lexicon.formCount),
    lemmas: number.format(lexicon.lemmaCount),
    date: new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium' }).format(new Date(lexicon.importedAt)),
  })
})

const lastRunNote = computed(() => {
  const run = state.value?.lastRun
  if (!run) return null
  if (busy.value) return dt('running')
  if (run.status === 'needs-you') return dt('missing')
  if (run.status === 'failed') return dt('failed')
  if (run.status === 'completed' && run.totalBooks === 0) return dt('upToDate')
  if (run.status === 'completed' || run.status === 'cancelled') {
    return dt('lastRun', { measured: run.measuredBooks, total: run.totalBooks, failed: run.failedBooks })
  }
  return null
})

function schedule(): void {
  if (timer) clearTimeout(timer)
  timer = busy.value ? setTimeout(() => void load(), POLL_MS) : null
}

async function load(): Promise<void> {
  try {
    state.value = await fetchBookLevelsWordList()
  } catch (reason) {
    toast.error(errorMessage(reason, `${DISCOVER_MESSAGE_ROOT}.levels.wordList.loadFailed`))
  } finally {
    schedule()
  }
}

async function handleImport(): Promise<void> {
  asking.value = true
  try {
    state.value = await importBookLevelsWordList()
    toast.success(dt('asked'))
  } catch (reason) {
    toast.error(errorMessage(reason, `${DISCOVER_MESSAGE_ROOT}.levels.wordList.importFailed`))
  } finally {
    asking.value = false
    schedule()
  }
}

onMounted(load)
onBeforeUnmount(() => {
  if (timer) clearTimeout(timer)
})
</script>

<template>
  <div class="flex flex-col gap-2 border-t border-border px-4 py-3 md:px-5" data-testid="discover-word-list">
    <p class="text-sm font-medium">{{ dt('title') }}</p>
    <p class="text-xs text-muted-foreground">{{ dt('hint') }}</p>
    <p class="text-sm" data-testid="discover-word-list-current">{{ current }}</p>
    <div v-if="state?.lastRun" class="flex flex-wrap items-center gap-2" data-testid="discover-word-list-run">
      <JobStatusBadge :status="state.lastRun.status" />
      <span v-if="lastRunNote" class="text-xs text-muted-foreground">{{ lastRunNote }}</span>
    </div>
    <button
      type="button"
      class="inline-flex w-fit items-center gap-2 rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-50"
      :disabled="asking || busy || state === null"
      data-testid="discover-word-list-import"
      @click="handleImport"
    >
      <Loader2 v-if="asking || busy" class="size-3.5 animate-spin" aria-hidden="true" />
      <BookA v-else class="size-3.5" aria-hidden="true" />
      {{ dt('button') }}
    </button>
    <p class="text-xs text-muted-foreground" data-testid="discover-word-list-attribution">{{ dt('attribution') }}</p>
  </div>
</template>
