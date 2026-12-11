<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { ChevronDown, ChevronRight, Library, Loader2 } from '@lucide/vue'
import { MY_SERIES_BUCKETS, type MySeriesBucket, type MySeriesResponse, type MySeriesRow } from '@bookorbit/types'
import PageTitleRow from '@/components/page-header/PageTitleRow.vue'
import { useCoverVersions } from '@/features/book/composables/useCoverVersions'
import { formatDate } from '@/i18n/formatters'
import { errorMessage } from '@/lib/api-json'
import { useRequestLanguageDefault } from '@/features/book-requests/composables/useRequestDestinationDefault'
import BulkResultSheet from '@/features/bulk-request/components/BulkResultSheet.vue'
import { useBulkRequestRun } from '@/features/bulk-request/composables/useBulkRequestRun'
import { fetchMySeries } from '../api/seriesCatalog.api'
import { asDay, nextPayload } from '../lib/timeline'
import ReadBackfillPanel from '../components/ReadBackfillPanel.vue'
import SeriesFollowPrompts from '../components/SeriesFollowPrompts.vue'
import SeriesUpgrades from '../components/SeriesUpgrades.vue'
import SeriesSettingsPanel from '../components/SeriesSettingsPanel.vue'
import { SERIES_CATALOG_MESSAGE_ROOT, installSeriesCatalogMessages } from '../i18n'

installSeriesCatalogMessages()

/** Every series she has a book of, in one bucket each, most recently read first. */
const { t } = useI18n()
function st(key: string, params: Record<string, unknown> = {}): string {
  return t(`${SERIES_CATALOG_MESSAGE_ROOT}.${key}`, params)
}
const { coverUrl } = useCoverVersions()
const language = useRequestLanguageDefault()
const run = useBulkRequestRun()

const data = shallowRef<MySeriesResponse | null>(null)
const loading = ref(true)
const followedOnly = ref(false)
const format = ref<'any' | 'ebook' | 'audiobook'>('any')
const author = ref('')
const collapsed = ref<Set<MySeriesBucket>>(new Set(['finished']))

const authors = computed(() => [...new Set((data.value?.rows ?? []).flatMap((row) => row.authors))].sort((a, b) => a.localeCompare(b)))
const visible = computed(() =>
  (data.value?.rows ?? []).filter((row) => {
    if (followedOnly.value && !row.followed) return false
    if (author.value && !row.authors.includes(author.value)) return false
    if (format.value !== 'any' && row.progress[format.value] === 0) return false
    return true
  }),
)
const groups = computed(() => MY_SERIES_BUCKETS.map((bucket) => ({ bucket, rows: visible.value.filter((row) => row.bucket === bucket) })))

async function load() {
  loading.value = true
  try {
    data.value = await fetchMySeries()
  } catch (reason) {
    toast.error(errorMessage(reason, `${SERIES_CATALOG_MESSAGE_ROOT}.loadFailed`))
  } finally {
    loading.value = false
  }
}

function toggle(bucket: MySeriesBucket) {
  const next = new Set(collapsed.value)
  if (next.has(bucket)) next.delete(bucket)
  else next.add(bucket)
  collapsed.value = next
}

function nextText(row: MySeriesRow): string | null {
  if (!row.next) return null
  return row.next.label ? st('mySeries.next', { label: row.next.label, title: row.next.title }) : st('mySeries.nextNoLabel', { title: row.next.title })
}

function cover(row: MySeriesRow): string | null {
  if (row.next?.coverBookId) return coverUrl(row.next.coverBookId)
  return row.next?.coverUrl ?? null
}

function handleGet(row: MySeriesRow) {
  const payload = nextPayload(row, language.resolveLanguage(null))
  if (payload) void run.send('complete', [payload])
}

onMounted(() => {
  void language.load()
  void load()
})
</script>

<template>
  <div class="mx-auto flex w-full max-w-5xl flex-col gap-5 pt-2 pb-10" data-testid="my-series-view">
    <header class="flex flex-col gap-2">
      <PageTitleRow :title="st('mySeries.title')" :icon="Library" />
      <p class="text-sm text-muted-foreground">{{ st('mySeries.subtitle') }}</p>
    </header>

    <SeriesUpgrades @changed="load" />
    <SeriesFollowPrompts @changed="load" />

    <div class="flex flex-wrap items-center gap-3 text-sm">
      <label class="flex items-center gap-1.5"><input v-model="followedOnly" type="checkbox" class="accent-primary" />{{ st('mySeries.filters.followed') }}</label>
      <select v-model="format" class="h-8 rounded-md border border-input bg-background px-2" :aria-label="st('mySeries.filters.format')">
        <option value="any">{{ st('mySeries.filters.all') }}</option>
        <option value="ebook">{{ st('formats.ebook') }}</option>
        <option value="audiobook">{{ st('formats.audiobook') }}</option>
      </select>
      <select v-model="author" class="h-8 max-w-56 rounded-md border border-input bg-background px-2" :aria-label="st('mySeries.filters.author')">
        <option value="">{{ st('mySeries.filters.anyAuthor') }}</option>
        <option v-for="name in authors" :key="name" :value="name">{{ name }}</option>
      </select>
      <span class="flex-1" />
      <SeriesSettingsPanel @saved="load" />
      <ReadBackfillPanel @applied="load" />
    </div>

    <p v-if="loading" class="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 class="size-4 animate-spin" aria-hidden="true" /></p>
    <p v-else-if="data && data.rows.length === 0" class="text-sm text-muted-foreground">{{ st('mySeries.empty') }}</p>
    <template v-else>
      <section v-for="group in groups" :key="group.bucket" class="space-y-2" :data-testid="`my-series-${group.bucket}`">
        <button type="button" class="flex w-full items-center gap-2 text-start" :aria-expanded="!collapsed.has(group.bucket)" @click="toggle(group.bucket)">
          <component :is="collapsed.has(group.bucket) ? ChevronRight : ChevronDown" class="size-4" aria-hidden="true" />
          <h2 class="text-base font-semibold">{{ st(`mySeries.buckets.${group.bucket}`) }}</h2>
          <span class="rounded-full bg-muted px-2 text-xs tabular-nums" data-testid="my-series-count">{{ group.rows.length }}</span>
          <span class="truncate text-xs text-muted-foreground">{{ st(`mySeries.bucketHint.${group.bucket}`) }}</span>
        </button>
        <ul v-if="!collapsed.has(group.bucket)" class="divide-y divide-border rounded-lg border border-border bg-card">
          <li v-for="row in group.rows" :key="row.seriesId" class="flex items-center gap-3 p-2.5" data-testid="my-series-row">
            <div class="h-14 w-10 shrink-0 overflow-hidden rounded-sm bg-muted">
              <img v-if="cover(row)" :src="cover(row)!" alt="" class="size-full object-cover" loading="lazy" />
            </div>
            <div class="min-w-0 flex-1">
              <RouterLink :to="{ name: 'series-detail', params: { seriesId: row.seriesId } }" class="font-medium hover:underline">{{ row.name }}</RouterLink>
              <span v-if="row.authors.length" class="ms-2 text-xs text-muted-foreground">{{ row.authors.join(', ') }}</span>
              <p class="text-xs text-muted-foreground">{{ st('mySeries.progress', { ...row.progress }) }}</p>
              <p v-if="nextText(row)" class="truncate text-xs">
                {{ nextText(row) }}
                <span v-if="row.next?.releaseDate && group.bucket === 'caughtUp'" class="text-muted-foreground"> · {{ st('mySeries.out', { date: formatDate(asDay(row.next.releaseDate)) }) }}</span>
              </p>
            </div>
            <RouterLink
              v-if="row.next?.bookId && (group.bucket === 'upNextOwned' || group.bucket === 'notStarted' || group.bucket === 'stalled')"
              :to="{ name: 'book-detail', params: { bookId: row.next.bookId } }"
              class="shrink-0 rounded-md border border-input px-3 py-1.5 text-xs font-medium hover:bg-muted"
            >
              {{ row.next.formats.includes('ebook') ? st('mySeries.read') : st('mySeries.listen') }}
            </RouterLink>
            <button
              v-else-if="group.bucket === 'upNextMissing' && nextPayload(row, null)"
              type="button"
              class="shrink-0 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              :disabled="run.sending.value"
              data-testid="my-series-get"
              @click="handleGet(row)"
            >
              {{ st('mySeries.get') }}
            </button>
          </li>
        </ul>
      </section>
    </template>
    <BulkResultSheet :batch="run.batch.value" :open="run.open.value" @close="run.close" />
  </div>
</template>
