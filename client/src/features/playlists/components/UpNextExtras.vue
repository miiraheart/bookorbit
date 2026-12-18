<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import { BookOpen, Headphones, History, ListPlus, LoaderCircle, Undo2 } from '@lucide/vue'
import type { PlaylistItemView, SeriesSummary, UpNextFillMode, UpNextHistoryEntry } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { formatRelativeTimeFromNow } from '@/i18n/formatters'
import BookCoverImage from '@/features/book/components/BookCoverImage.vue'
import { fetchSeries } from '@/features/series/api/series'
import { usePlaylists } from '../composables/usePlaylists'
import { usePlaylistText } from '../i18n'
import { fileFor, readerLocation, resolveFormat } from '../lib/playlist-open'
import { playlistsApi } from '../lib/playlists-api'

/** What only the queue has: the book open now, recently finished with undo, and filling from a playlist or a series. */
const props = defineProps<{ now: PlaylistItemView | null; history: UpNextHistoryEntry[] }>()
const emit = defineEmits<{ undo: [bookId: number]; changed: [] }>()

const pt = usePlaylistText()
const router = useRouter()
const { manualPlaylists, ensureLoaded } = usePlaylists()
void ensureLoaded()

const source = ref<'playlist' | 'series'>('playlist')
const playlistId = ref<number | null>(null)
const seriesQuery = ref('')
const seriesResults = ref<SeriesSummary[]>([])
const seriesId = ref<number | null>(null)
const filling = ref(false)

const nowFormat = computed(() => (props.now?.book ? resolveFormat(props.now.book, props.now.format) : null))

function openNow() {
  const book = props.now?.book
  if (!book || !nowFormat.value) return
  const file = fileFor(book, nowFormat.value)
  if (file) void router.push(readerLocation(book.id, file))
}

let searchTimer: ReturnType<typeof setTimeout> | null = null
watch(seriesQuery, (query) => {
  if (searchTimer) clearTimeout(searchTimer)
  seriesId.value = null
  if (!query.trim()) {
    seriesResults.value = []
    return
  }
  searchTimer = setTimeout(async () => {
    try {
      seriesResults.value = (await fetchSeries({ q: query.trim(), page: 0, size: 8, sort: 'name', order: 'asc' })).items
    } catch {
      seriesResults.value = []
    }
  }, 250)
})

const canFill = computed(() => !filling.value && (source.value === 'playlist' ? playlistId.value !== null : seriesId.value !== null))

function handleUndo(bookId: number) {
  emit('undo', bookId)
}

function pickSource(option: 'playlist' | 'series') {
  source.value = option
}

function pickPlaylist(value: string | number) {
  playlistId.value = value === '' ? null : Number(value)
}

function pickSeries(series: SeriesSummary) {
  seriesId.value = series.id
  seriesQuery.value = series.name
}

function fillAppend() {
  void fill('append')
}

function fillReplace() {
  void fill('replace')
}

async function fill(mode: UpNextFillMode) {
  const id = source.value === 'playlist' ? playlistId.value : seriesId.value
  if (id === null || filling.value) return
  filling.value = true
  try {
    const result = await playlistsApi.upNextFill({ source: source.value, id, mode })
    toast.success(pt('upNext.filled', { count: result.added }))
    emit('changed')
  } catch (error) {
    toast.error(error instanceof Error ? error.message : pt('upNext.fillFailed'))
  } finally {
    filling.value = false
  }
}
</script>

<template>
  <div class="mt-4 grid gap-3 md:grid-cols-3" data-testid="up-next-extras">
    <section class="rounded-xl border border-border bg-card/70 p-3 backdrop-blur-md">
      <p class="text-[11px] font-semibold uppercase tracking-wider text-primary">{{ pt('upNext.now') }}</p>
      <div v-if="now?.book" class="mt-2 flex items-center gap-3">
        <BookCoverImage :book-id="now.book.id" :version="now.book.coverVersion" class="h-16 w-11 shrink-0 rounded-sm object-cover" />
        <div class="min-w-0 flex-1">
          <p class="truncate text-sm font-medium">{{ now.book.title }}</p>
          <p class="truncate text-xs text-muted-foreground">{{ now.book.authors.join(', ') }}</p>
          <Button size="sm" class="mt-1.5 h-7" data-testid="up-next-now-open" @click="openNow">
            <Headphones v-if="nowFormat === 'audiobook'" class="mr-1 size-3.5" />
            <BookOpen v-else class="mr-1 size-3.5" />
            {{ pt('upNext.resume') }}
          </Button>
        </div>
      </div>
      <p v-else class="mt-2 text-sm text-muted-foreground">{{ pt('upNext.nothingNow') }}</p>
    </section>

    <section class="rounded-xl border border-border bg-card/70 p-3 backdrop-blur-md" data-testid="up-next-history">
      <p class="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        <History class="size-3.5" />{{ pt('upNext.recentlyFinished') }}
      </p>
      <ul v-if="history.length > 0" class="mt-2 max-h-36 space-y-1 overflow-y-auto">
        <li v-for="entry in history" :key="entry.bookId" class="flex items-center gap-2 text-sm">
          <RouterLink :to="{ name: 'book-detail', params: { bookId: entry.bookId } }" class="min-w-0 flex-1 truncate hover:underline">{{
            entry.title
          }}</RouterLink>
          <span class="shrink-0 text-xs text-muted-foreground">{{ formatRelativeTimeFromNow(entry.finishedAt) }}</span>
          <button
            class="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            :aria-label="pt('upNext.undo', { title: entry.title ?? '' })"
            :title="pt('upNext.undo', { title: entry.title ?? '' })"
            :data-testid="`up-next-undo-${entry.bookId}`"
            @click="handleUndo(entry.bookId)"
          >
            <Undo2 class="size-3.5" />
          </button>
        </li>
      </ul>
      <p v-else class="mt-2 text-sm text-muted-foreground">{{ pt('upNext.noHistory') }}</p>
    </section>

    <section class="rounded-xl border border-border bg-card/70 p-3 backdrop-blur-md" data-testid="up-next-fill">
      <p class="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        <ListPlus class="size-3.5" />{{ pt('upNext.fill') }}
      </p>
      <div class="mt-2 flex gap-1">
        <button
          v-for="option in ['playlist', 'series'] as const"
          :key="option"
          type="button"
          class="rounded-md border px-2 py-0.5 text-xs"
          :class="source === option ? 'border-primary bg-primary/10 text-primary' : 'border-border'"
          @click="pickSource(option)"
        >
          {{ pt(`upNext.fillFrom.${option}`) }}
        </button>
      </div>
      <Select
        v-if="source === 'playlist'"
        :model-value="playlistId ?? ''"
        class="mt-2 h-8 text-sm"
        :aria-label="pt('upNext.fillFrom.playlist')"
        @update:model-value="pickPlaylist"
      >
        <option value="" disabled>{{ pt('upNext.pickPlaylist') }}</option>
        <option v-for="playlist in manualPlaylists" :key="playlist.id" :value="playlist.id">{{ playlist.name }}</option>
      </Select>
      <div v-else class="mt-2">
        <Input v-model="seriesQuery" class="h-8" :placeholder="pt('upNext.searchSeries')" />
        <ul v-if="seriesResults.length > 0 && seriesId === null" class="mt-1 max-h-28 overflow-y-auto rounded-md border border-border">
          <li v-for="series in seriesResults" :key="series.id">
            <button type="button" class="w-full truncate px-2 py-1 text-start text-sm hover:bg-muted" @click="pickSeries(series)">
              {{ series.name }}
            </button>
          </li>
        </ul>
      </div>
      <div class="mt-2 flex gap-2">
        <Button size="sm" variant="outline" class="h-7 flex-1" :disabled="!canFill" @click="fillAppend">
          <LoaderCircle v-if="filling" class="mr-1 size-3.5 animate-spin motion-reduce:animate-none" />{{ pt('upNext.append') }}
        </Button>
        <Button size="sm" variant="outline" class="h-7 flex-1" :disabled="!canFill" @click="fillReplace">{{ pt('upNext.replace') }}</Button>
      </div>
    </section>
  </div>
</template>
