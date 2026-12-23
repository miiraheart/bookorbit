<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { BookA, Gauge, Loader2 } from '@lucide/vue'
import type { BookLevelsWordList } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import JobStatusBadge from '@/features/jobs/components/JobStatusBadge.vue'
import { errorMessage } from '@/lib/api-json'
import { fetchBookLevelsWordList, importBookLevelsWordList, measureBookLevels } from '../api/discover.api'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'

/**
 * Settings > Discover, for an admin: the French word list the reading levels are measured with, its import
 * from the configured file, the measure that reads only the imported list (both runs on the Jobs page), and
 * the attribution its licence asks for.
 */
const POLL_MS = 2000
const KEY = `${DISCOVER_MESSAGE_ROOT}.levels.wordList`

const { t, locale } = useI18n()
const dt = (key: string, params: Record<string, unknown> = {}) => t(`${KEY}.${key}`, params)

const state = ref<BookLevelsWordList | null>(null)
const asking = ref<'import' | 'measure' | null>(null)
let timer: ReturnType<typeof setTimeout> | null = null

const isBusy = (status: string | undefined) => status === 'queued' || status === 'running'
const importBusy = computed(() => isBusy(state.value?.lastImport?.status))
const measureBusy = computed(() => isBusy(state.value?.lastMeasure?.status))
const number = computed(() => new Intl.NumberFormat(locale.value))

const current = computed(() => {
  const lexicon = state.value?.lexicon
  if (!lexicon) return dt('none')
  return dt('current', {
    name: lexicon.name,
    forms: number.value.format(lexicon.formCount),
    lemmas: number.value.format(lexicon.lemmaCount),
    date: new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium' }).format(new Date(lexicon.importedAt)),
  })
})

const importNote = computed(() => {
  const run = state.value?.lastImport
  if (!run) return null
  if (run.status === 'queued' && state.value?.lastMeasure?.status === 'running') return dt('importWaits')
  if (importBusy.value) return dt('importing')
  if (run.status === 'failed' && run.errorCode === 'lexicon-missing') return dt('missing', { path: state.value?.path })
  if (run.status === 'failed') return dt('lastImportFailed')
  if (run.status === 'completed' && !run.formsImported) return dt('unchanged')
  if (run.status === 'completed') {
    return dt('importedRows', { forms: number.value.format(run.formsImported ?? 0), lemmas: number.value.format(run.lemmasImported ?? 0) })
  }
  return null
})

const measureNote = computed(() => {
  const run = state.value?.lastMeasure
  if (!run) return null
  if (measureBusy.value) return dt('measuring')
  if (run.status === 'needs-you') return dt('notImported')
  if (run.status === 'failed') return dt('lastMeasureFailed')
  if (run.status === 'completed' && run.totalBooks === 0) return dt('upToDate')
  if (run.status === 'completed' || run.status === 'cancelled') {
    return dt('lastRun', { measured: run.measuredBooks, total: run.totalBooks, failed: run.failedBooks })
  }
  return null
})

const staleNote = computed(() => {
  const stale = state.value?.staleBooks
  if (stale === null || stale === undefined || measureBusy.value) return null
  return dt('stale', { count: stale, n: number.value.format(stale) })
})

const canMeasure = computed(() => state.value !== null && state.value.lexicon !== null)
/** With no list, the measure button says why it is off, unless the last measure already says so. */
const noListNote = computed(() => state.value !== null && state.value.lexicon === null && state.value.lastMeasure?.status !== 'needs-you')

function schedule(): void {
  if (timer) clearTimeout(timer)
  timer = importBusy.value || measureBusy.value ? setTimeout(() => void load(), POLL_MS) : null
}

async function load(): Promise<void> {
  try {
    state.value = await fetchBookLevelsWordList()
  } catch (reason) {
    toast.error(errorMessage(reason, `${KEY}.loadFailed`))
  } finally {
    schedule()
  }
}

async function ask(kind: 'import' | 'measure'): Promise<void> {
  asking.value = kind
  try {
    state.value = kind === 'import' ? await importBookLevelsWordList() : await measureBookLevels()
    toast.success(dt(kind === 'import' ? 'importAsked' : 'measureAsked'))
  } catch (reason) {
    toast.error(errorMessage(reason, `${KEY}.${kind === 'import' ? 'askImportFailed' : 'askMeasureFailed'}`))
  } finally {
    asking.value = null
    schedule()
  }
}

function handleImport(): Promise<void> {
  return ask('import')
}

function handleMeasure(): Promise<void> {
  return ask('measure')
}

onMounted(load)
onBeforeUnmount(() => {
  if (timer) clearTimeout(timer)
})
</script>

<template>
  <div class="flex flex-col gap-3 border-t border-border px-4 py-3 md:px-5" data-testid="discover-word-list">
    <div class="flex flex-col gap-1">
      <p class="text-sm font-medium">{{ dt('title') }}</p>
      <p class="text-xs text-muted-foreground">{{ dt('hint', { path: state?.path ?? '' }) }}</p>
      <p class="text-sm" data-testid="discover-word-list-current">{{ current }}</p>
    </div>
    <div class="flex flex-col gap-2">
      <div v-if="state?.lastImport" class="flex flex-wrap items-center gap-2" data-testid="discover-word-list-run">
        <JobStatusBadge :status="state.lastImport.status" />
        <span v-if="importNote" class="text-xs text-muted-foreground">{{ importNote }}</span>
      </div>
      <Button
        size="sm"
        variant="outline"
        class="w-fit"
        :disabled="asking !== null || importBusy || state === null"
        data-testid="discover-word-list-import"
        @click="handleImport"
      >
        <Loader2 v-if="asking === 'import' || importBusy" class="size-3.5 animate-spin" aria-hidden="true" />
        <BookA v-else class="size-3.5" aria-hidden="true" />
        {{ dt('importButton') }}
      </Button>
    </div>
    <div class="flex flex-col gap-2">
      <div v-if="state?.lastMeasure" class="flex flex-wrap items-center gap-2" data-testid="discover-word-list-measure-run">
        <JobStatusBadge :status="state.lastMeasure.status" />
        <span v-if="measureNote" class="text-xs text-muted-foreground">{{ measureNote }}</span>
      </div>
      <p v-if="staleNote" class="text-xs text-muted-foreground" data-testid="discover-word-list-stale">{{ staleNote }}</p>
      <p v-else-if="noListNote" class="text-xs text-muted-foreground" data-testid="discover-word-list-no-list">{{ dt('notImported') }}</p>
      <Button
        size="sm"
        variant="outline"
        class="w-fit"
        :disabled="asking !== null || measureBusy || !canMeasure"
        data-testid="discover-word-list-measure"
        @click="handleMeasure"
      >
        <Loader2 v-if="asking === 'measure' || measureBusy" class="size-3.5 animate-spin" aria-hidden="true" />
        <Gauge v-else class="size-3.5" aria-hidden="true" />
        {{ dt('measureButton') }}
      </Button>
    </div>
    <p class="text-xs text-muted-foreground" data-testid="discover-word-list-attribution">{{ dt('attribution') }}</p>
  </div>
</template>
