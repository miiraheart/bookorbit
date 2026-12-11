<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { toast } from 'vue-sonner'
import { Loader2, Search, UserRoundCheck } from '@lucide/vue'
import type { AuthorHit, SeriesFollowSummary, Watch } from '@bookorbit/types'
import PageTitleRow from '@/components/page-header/PageTitleRow.vue'
import { Button } from '@/components/ui/button'
import { formatDate } from '@/i18n/formatters'
import { errorMessage } from '@/lib/api-json'
import { fetchWatches, searchAuthors, stopWatch } from '../api/watches.api'
import SeriesFollowDialog from '../components/SeriesFollowDialog.vue'
import { SERIES_CATALOG_MESSAGE_ROOT, installSeriesCatalogMessages } from '../i18n'
import { asDay } from '../lib/timeline'

installSeriesCatalogMessages()

/** The authors she follows, each with the books it is watching, and a search to follow another. */
const { t } = useI18n()
function st(key: string, params: Record<string, unknown> = {}): string {
  return t(`${SERIES_CATALOG_MESSAGE_ROOT}.${key}`, params)
}
const route = useRoute()
const watches = ref<Watch[]>([])
const loading = ref(true)
const query = ref(typeof route.query.author === 'string' ? route.query.author : '')
const hits = ref<AuthorHit[] | null>(null)
const searching = ref(false)
const dialog = ref<{ author: { slug: string; name: string }; current: SeriesFollowSummary | null } | null>(null)

const authors = computed(() =>
  watches.value
    .filter((watch) => watch.kind === 'author')
    .map((author) => ({
      author,
      books: watches.value
        .filter((watch) => watch.parentId === author.id)
        .sort((a, b) => (a.releaseDate ?? '9999').localeCompare(b.releaseDate ?? '9999')),
    })),
)

async function load() {
  loading.value = true
  try {
    watches.value = await fetchWatches()
  } catch (reason) {
    toast.error(errorMessage(reason, `${SERIES_CATALOG_MESSAGE_ROOT}.loadFailed`))
  } finally {
    loading.value = false
  }
}

async function handleSearch() {
  if (!query.value.trim()) return
  searching.value = true
  try {
    hits.value = await searchAuthors(query.value.trim())
  } catch (reason) {
    hits.value = null
    toast.error(errorMessage(reason, `${SERIES_CATALOG_MESSAGE_ROOT}.loadFailed`))
  } finally {
    searching.value = false
  }
}

function summaryOf(watch: Watch): SeriesFollowSummary {
  return {
    watchId: watch.id,
    formats: watch.formats,
    scope: watch.scope,
    includeMissing: watch.includeMissing,
    alertBelowWish: watch.alertBelowWish,
    cutoffTiers: watch.cutoffTiers,
    patienceDays: watch.patienceDays,
  }
}

function openFollow(hit: AuthorHit) {
  const existing = authors.value.find((entry) => entry.author.authorSlug === hit.slug)?.author
  dialog.value = { author: { slug: hit.slug, name: hit.name }, current: existing ? summaryOf(existing) : null }
}

function openEdit(watch: Watch) {
  dialog.value = { author: { slug: watch.authorSlug ?? '', name: watch.title }, current: summaryOf(watch) }
}

async function handleStop(watch: Watch) {
  try {
    await stopWatch(watch.id)
    toast.success(st('following.stopped', { name: watch.title }))
    await load()
  } catch (reason) {
    toast.error(errorMessage(reason, `${SERIES_CATALOG_MESSAGE_ROOT}.followFailed`))
  }
}

function states(watch: Watch): string {
  return watch.tracks.map((track) => `${st(`formats.${track.mediaKind}`)}: ${st(`following.trackStates.${track.state}`)}`).join(' · ')
}

onMounted(() => {
  void load()
  if (query.value) void handleSearch()
})
</script>

<template>
  <div class="mx-auto flex w-full max-w-4xl flex-col gap-6 pt-2 pb-10" data-testid="following-view">
    <header class="flex flex-col gap-2">
      <PageTitleRow :title="st('following.title')" :icon="UserRoundCheck" />
      <p class="text-sm text-muted-foreground">{{ st('following.searchHint') }}</p>
    </header>

    <form class="flex gap-2" @submit.prevent="handleSearch">
      <input
        v-model="query"
        type="search"
        :placeholder="st('following.search')"
        :aria-label="st('following.search')"
        class="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm"
        data-testid="following-search"
      />
      <Button type="submit" :disabled="searching || !query.trim()">
        <Loader2 v-if="searching" class="size-4 animate-spin" aria-hidden="true" />
        <Search v-else class="size-4" aria-hidden="true" />
      </Button>
    </form>
    <p v-if="hits && hits.length === 0" class="text-sm text-muted-foreground">{{ st('following.noHits') }}</p>
    <ul v-if="hits && hits.length" class="divide-y divide-border rounded-lg border border-border bg-card" data-testid="following-hits">
      <li v-for="hit in hits" :key="hit.slug" class="flex items-center gap-3 p-2.5 text-sm">
        <div class="min-w-0 flex-1">
          <p class="font-medium">
            {{ hit.name }}
            <span v-if="hit.booksCount !== null" class="text-xs font-normal text-muted-foreground"> · {{ st('following.books', { count: hit.booksCount }) }}</span>
          </p>
          <p v-if="hit.books.length" class="truncate text-xs text-muted-foreground">{{ hit.books.join(' · ') }}</p>
        </div>
        <Button size="sm" data-testid="following-follow" @click="openFollow(hit)">{{ st('following.follow') }}</Button>
      </li>
    </ul>

    <section class="space-y-3">
      <h2 class="text-base font-semibold">{{ st('following.authors') }}</h2>
      <p v-if="loading" class="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 class="size-4 animate-spin" aria-hidden="true" /></p>
      <p v-else-if="authors.length === 0" class="text-sm text-muted-foreground">{{ st('following.none') }}</p>
      <article v-for="entry in authors" :key="entry.author.id" class="rounded-lg border border-border bg-card" data-testid="following-author">
        <div class="flex flex-wrap items-center gap-2 border-b border-border p-3">
          <p class="min-w-0 flex-1 font-medium">{{ entry.author.title }}</p>
          <Button size="sm" variant="ghost" @click="openEdit(entry.author)">{{ st('following.edit') }}</Button>
          <Button size="sm" variant="ghost" data-testid="following-stop" @click="handleStop(entry.author)">{{ st('following.stop') }}</Button>
        </div>
        <p v-if="entry.books.length === 0" class="p-3 text-sm text-muted-foreground">{{ st('following.noBooks') }}</p>
        <ul v-else class="divide-y divide-border">
          <li v-for="book in entry.books" :key="book.id" class="flex flex-wrap items-baseline gap-x-3 gap-y-1 p-2.5 text-sm">
            <span class="w-28 shrink-0 text-xs text-muted-foreground tabular-nums">
              {{ book.releaseDate ? st('following.releases', { date: formatDate(asDay(book.releaseDate)) }) : st('following.undated') }}
            </span>
            <span class="min-w-0 flex-1 font-medium">{{ book.title }}</span>
            <span class="text-xs text-muted-foreground">{{ states(book) }}</span>
          </li>
        </ul>
      </article>
    </section>

    <SeriesFollowDialog
      :open="dialog !== null"
      :series-id="null"
      :series-name="dialog?.author.name ?? ''"
      :author="dialog?.author ?? null"
      :volume="null"
      :current="dialog?.current ?? null"
      @close="dialog = null"
      @changed="load"
    />
  </div>
</template>
