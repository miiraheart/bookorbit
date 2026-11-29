<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { History, Timer } from '@lucide/vue'
import {
  READING_SESSION_LIST_KINDS,
  READING_SESSION_SOURCE_BUCKET_LABELS,
  READING_SESSION_SOURCE_BUCKETS,
  type ReadingSessionListKind,
  type ReadingSessionSourceBucket,
} from '@bookorbit/types'
import PageTitleRow from '@/components/page-header/PageTitleRow.vue'
import HistoryViewSwitch from '../components/HistoryViewSwitch.vue'
import SessionList from '../components/SessionList.vue'
import type { ReadingSessionListParams } from '../api/reading-sessions.api'
import { useReadingSessionList } from '../composables/useReadingSessionList'

const { t } = useI18n()

const source = ref<ReadingSessionSourceBucket | null>(null)
const kind = ref<ReadingSessionListKind | null>(null)
const params = computed<ReadingSessionListParams>(() => ({ source: source.value, kind: kind.value }))
const list = useReadingSessionList(params)

const filtered = computed(() => source.value !== null || kind.value !== null)
const showEmpty = computed(() => list.loaded.value && !list.loading.value && !list.error.value && list.total.value === 0)
const kinds = [null, ...READING_SESSION_LIST_KINDS] as const

function toggleClass(active: boolean) {
  return [
    'inline-flex h-7 items-center gap-1 rounded-[5px] px-2 text-[11.5px] font-semibold transition-colors',
    active ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
  ]
}

function kindLabel(value: ReadingSessionListKind | null) {
  return value === null ? t('readingHistory.sessions.filters.allKinds') : t(`readingHistory.sessions.filters.${value}`)
}

function handleKind(value: ReadingSessionListKind | null) {
  kind.value = value
}

function handleSource(event: Event) {
  const value = (event.target as HTMLSelectElement).value
  source.value = (READING_SESSION_SOURCE_BUCKETS as readonly string[]).includes(value) ? (value as ReadingSessionSourceBucket) : null
}

function handleLoadMore() {
  list.loadMore()
}

function handleRetry() {
  list.refresh()
}
</script>

<template>
  <div class="flex w-full flex-col gap-4 pt-2 pb-4">
    <PageTitleRow class="shrink-0" :eyebrow="t('components.sidebar.zones.reading')" :title="t('readingHistory.title')" :icon="History">
      <template #actions>
        <HistoryViewSwitch current="sessions" />
      </template>
    </PageTitleRow>

    <section class="min-w-0 rounded-xl border border-border bg-card" :aria-label="t('readingHistory.sessions.listLabel')" :aria-busy="list.loading.value">
      <div class="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <div class="flex h-8 shrink-0 items-center gap-0.5 rounded-md border border-border bg-muted/40 p-0.5" role="group" :aria-label="t('readingHistory.sessions.filters.kind')">
          <button
            v-for="value in kinds"
            :key="value ?? 'all'"
            type="button"
            :class="toggleClass(kind === value)"
            :aria-pressed="kind === value"
            :data-test="`sessions-kind-${value ?? 'all'}`"
            @click="handleKind(value)"
          >
            {{ kindLabel(value) }}
          </button>
        </div>
        <label class="sr-only" for="reading-sessions-source">{{ t('readingHistory.sessions.filters.source') }}</label>
        <select
          id="reading-sessions-source"
          :value="source ?? ''"
          data-test="sessions-source"
          class="h-7 shrink-0 rounded-md border border-border bg-muted/40 px-2 text-[11.5px] font-semibold text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
          @change="handleSource"
        >
          <option value="">{{ t('readingHistory.sessions.filters.allSources') }}</option>
          <option v-for="bucket in READING_SESSION_SOURCE_BUCKETS" :key="bucket" :value="bucket">{{ READING_SESSION_SOURCE_BUCKET_LABELS[bucket] }}</option>
        </select>
        <span v-if="list.loaded.value" class="ms-auto text-[11.5px] text-muted-foreground tabular-nums" data-test="sessions-total">
          {{ t('readingHistory.sessions.total', { count: list.total.value }) }}
        </span>
      </div>

      <div class="px-3 pb-2 md:px-4">
        <div v-if="list.error.value" role="alert" class="my-6 rounded-md border border-destructive bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {{ t('readingHistory.sessions.error') }}
          <button type="button" class="ms-2 font-semibold underline underline-offset-2" @click="handleRetry">{{ t('readingHistory.retry') }}</button>
        </div>
        <div v-else-if="showEmpty" class="flex flex-col items-center gap-2 px-4 py-16 text-center" data-test="sessions-empty">
          <Timer class="size-8 text-muted-foreground" aria-hidden="true" />
          <p class="text-sm font-semibold text-foreground">
            {{ filtered ? t('readingHistory.sessions.empty.filteredTitle') : t('readingHistory.sessions.empty.title') }}
          </p>
        </div>
        <div v-else-if="!list.loaded.value" class="flex flex-col gap-3 py-4" aria-hidden="true">
          <span v-for="row in 6" :key="row" class="h-[60px] rounded-lg bg-muted/50" />
        </div>
        <SessionList v-else :sessions="list.items.value" :has-more="list.hasMore.value" :loading="list.loading.value" @load-more="handleLoadMore" />
      </div>
    </section>
  </div>
</template>
