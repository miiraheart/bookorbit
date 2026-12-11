<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { BellRing, CalendarDays, Copy, Loader2, RefreshCw } from '@lucide/vue'
import type { UpcomingCalendar, Watch } from '@bookorbit/types'
import PageTitleRow from '@/components/page-header/PageTitleRow.vue'
import { Button } from '@/components/ui/button'
import { formatDate } from '@/i18n/formatters'
import { errorMessage } from '@/lib/api-json'
import { copyToClipboard } from '@/lib/clipboard'
import { fetchCalendarFeed, fetchUpcoming, fetchWatches, stopWatch } from '../api/watches.api'
import { SERIES_CATALOG_MESSAGE_ROOT, installSeriesCatalogMessages } from '../i18n'
import { asDay } from '../lib/timeline'

installSeriesCatalogMessages()

/** What is coming: dated books of her series by month, the series she follows, and the calendar feed. */
const { t } = useI18n()
function st(key: string, params: Record<string, unknown> = {}): string {
  return t(`${SERIES_CATALOG_MESSAGE_ROOT}.${key}`, params)
}

const calendar = shallowRef<UpcomingCalendar | null>(null)
const follows = ref<Watch[]>([])
const feedUrl = ref<string | null>(null)
const loading = ref(true)

const months = computed(() => {
  const groups = new Map<string, UpcomingCalendar['releases']>()
  for (const release of calendar.value?.releases ?? []) {
    const month = release.date.slice(0, 7)
    groups.set(month, [...(groups.get(month) ?? []), release])
  }
  return [...groups.entries()].map(([month, releases]) => ({ month, releases }))
})
const seriesFollows = computed(() => follows.value.filter((watch) => watch.kind === 'series'))

function monthLabel(month: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })
}

async function load() {
  loading.value = true
  try {
    const [upcoming, watches] = await Promise.all([fetchUpcoming(), fetchWatches()])
    calendar.value = upcoming
    follows.value = watches
  } catch (reason) {
    toast.error(errorMessage(reason, `${SERIES_CATALOG_MESSAGE_ROOT}.loadFailed`))
  } finally {
    loading.value = false
  }
}

async function handleFeed(rotate: boolean) {
  try {
    feedUrl.value = (await fetchCalendarFeed(rotate)).url
    if (rotate) toast.message(st('upcoming.rotated'))
  } catch (reason) {
    toast.error(errorMessage(reason, `${SERIES_CATALOG_MESSAGE_ROOT}.loadFailed`))
  }
}

async function handleCopy() {
  if (feedUrl.value && (await copyToClipboard(feedUrl.value))) toast.success(st('upcoming.copied'))
}

async function handleStop(watch: Watch) {
  try {
    await stopWatch(watch.id)
    follows.value = follows.value.filter((entry) => entry.id !== watch.id && entry.parentId !== watch.id)
  } catch (reason) {
    toast.error(errorMessage(reason, `${SERIES_CATALOG_MESSAGE_ROOT}.followFailed`))
  }
}

onMounted(() => void load())
</script>

<template>
  <div class="mx-auto flex w-full max-w-4xl flex-col gap-6 pt-2 pb-10" data-testid="upcoming-view">
    <header class="flex flex-col gap-2">
      <PageTitleRow :title="st('upcoming.title')" :icon="CalendarDays" />
      <p class="text-sm text-muted-foreground">{{ st('upcoming.subtitle') }}</p>
    </header>

    <p v-if="loading" class="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 class="size-4 animate-spin" aria-hidden="true" /></p>
    <template v-else>
      <p v-if="months.length === 0" class="text-sm text-muted-foreground">{{ st('upcoming.empty') }}</p>
      <section v-for="group in months" :key="group.month" class="space-y-2">
        <h2 class="text-base font-semibold capitalize">{{ monthLabel(group.month) }}</h2>
        <ul class="divide-y divide-border rounded-lg border border-border bg-card">
          <li v-for="release in group.releases" :key="`${release.volumeId}-${release.mediaKind}-${release.date}`" class="flex items-center gap-3 p-2.5 text-sm" data-testid="upcoming-release">
            <span class="w-24 shrink-0 text-xs text-muted-foreground tabular-nums">{{ formatDate(asDay(release.date)) }}</span>
            <div class="min-w-0 flex-1">
              <p class="truncate font-medium">{{ release.title }}</p>
              <RouterLink v-if="release.seriesId" :to="{ name: 'series-detail', params: { seriesId: release.seriesId } }" class="text-xs text-muted-foreground hover:underline">
                {{ release.seriesName }}{{ release.label ? ` #${release.label}` : '' }}
              </RouterLink>
            </div>
            <span v-if="release.mediaKind" class="text-xs text-muted-foreground">{{ st(`formats.${release.mediaKind}`) }}</span>
            <span v-if="release.followed" class="inline-flex items-center gap-1 text-xs text-primary"><BellRing class="size-3.5" aria-hidden="true" />{{ st('upcoming.followed') }}</span>
          </li>
        </ul>
      </section>

      <section class="space-y-2">
        <h2 class="text-base font-semibold">{{ st('upcoming.follows') }}</h2>
        <p v-if="seriesFollows.length === 0" class="text-sm text-muted-foreground">{{ st('upcoming.noFollows') }}</p>
        <ul v-else class="divide-y divide-border rounded-lg border border-border bg-card">
          <li v-for="watch in seriesFollows" :key="watch.id" class="flex items-center gap-3 p-2.5 text-sm" data-testid="upcoming-follow">
            <div class="min-w-0 flex-1">
              <RouterLink :to="{ name: 'series-detail', params: { seriesId: watch.seriesId } }" class="font-medium hover:underline">{{ watch.title }}</RouterLink>
              <p class="text-xs text-muted-foreground">
                {{ st('upcoming.formatsOf', { formats: watch.formats.map((kind) => st(`formats.${kind}`)).join(', ') }) }} ·
                {{ watch.scope === 'download' ? st('upcoming.scopeDownload') : st('upcoming.scopeAlerts') }}
              </p>
            </div>
            <Button variant="ghost" size="sm" @click="handleStop(watch)">{{ st('upcoming.stop') }}</Button>
          </li>
        </ul>
      </section>

      <section class="space-y-2 rounded-xl border border-border bg-card p-4 text-sm">
        <h2 class="font-semibold">{{ st('upcoming.feed') }}</h2>
        <p class="text-muted-foreground">{{ st('upcoming.feedHint') }}</p>
        <Button v-if="!feedUrl" variant="outline" size="sm" data-testid="upcoming-feed" @click="handleFeed(false)"><CalendarDays class="size-4" aria-hidden="true" />{{ st('upcoming.feed') }}</Button>
        <div v-else class="flex flex-wrap items-center gap-2">
          <code class="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1 text-xs">{{ feedUrl }}</code>
          <Button variant="outline" size="sm" @click="handleCopy"><Copy class="size-4" aria-hidden="true" />{{ st('upcoming.copy') }}</Button>
          <Button variant="ghost" size="sm" @click="handleFeed(true)"><RefreshCw class="size-4" aria-hidden="true" />{{ st('upcoming.rotate') }}</Button>
        </div>
      </section>
    </template>
  </div>
</template>
