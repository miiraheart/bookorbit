<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import { ListOrdered, ListPlus } from '@lucide/vue'
import { UP_NEXT_PREVIEW_COUNT, type BookCard, type DashboardScrollerResponse } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import BookCoverArtwork from '@/features/book/components/BookCoverArtwork.vue'
import { useCoverVersions } from '@/features/book/composables/useCoverVersions'
import { useRefreshOnBookChanges } from '@/features/book/composables/useRefreshOnBookChanges'
import { useAddToPlaylist } from '../composables/useAddToPlaylist'
import { usePlaylistText } from '../i18n'

/** "Next 10": the head of the reader's Up next queue. Finished books leave it on their own. */
const pt = usePlaylistText()
const router = useRouter()
const { coverUrl } = useCoverVersions()
const { addToNew } = useAddToPlaylist()

const books = ref<BookCard[]>([])
const total = ref(0)
const loaded = ref(false)
const saving = ref(false)

const more = computed(() => Math.max(0, total.value - books.value.length))

async function load() {
  try {
    const res = await api(`/api/v1/dashboard/scrollers/next-up?limit=${UP_NEXT_PREVIEW_COUNT}`)
    if (!res.ok) return
    const body = (await res.json()) as DashboardScrollerResponse
    books.value = body.books
    total.value = body.total ?? body.books.length
  } finally {
    loaded.value = true
  }
}

async function saveAsPlaylist() {
  if (books.value.length === 0 || saving.value) return
  saving.value = true
  try {
    const res = await api('/api/v1/next-up')
    const ids = res.ok ? ((await res.json()) as { bookIds: number[] }).bookIds : books.value.map((book) => book.id)
    const name = pt('upNext.savedName', { date: new Date().toLocaleDateString() })
    const created = await addToNew(name, ids)
    toast.success(pt('upNext.saved', { name: created.name }))
    void router.push({ name: 'playlist', params: { id: created.id } })
  } catch {
    toast.error(pt('picker.createFailed'))
  } finally {
    saving.value = false
  }
}

onMounted(load)
useRefreshOnBookChanges(load, false)
</script>

<template>
  <section v-if="loaded" class="rounded-xl border border-border bg-card/70 p-4 backdrop-blur-md" data-testid="up-next-strip">
    <div class="mb-3 flex flex-wrap items-center gap-2">
      <RouterLink
        :to="{ name: 'playlists-up-next' }"
        class="flex items-center gap-2 text-sm font-semibold hover:underline"
        data-testid="up-next-open-page"
      >
        <ListOrdered class="size-4 text-primary" />{{ pt('upNext.title') }}
        <span class="rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary">{{
          pt('queueBadge')
        }}</span>
      </RouterLink>
      <span class="text-xs text-muted-foreground">{{ pt('upNext.hint') }}</span>
      <div class="ml-auto flex items-center gap-2">
        <Button v-if="books.length > 0" variant="ghost" size="sm" :disabled="saving" @click="saveAsPlaylist"
          ><ListPlus class="mr-1 size-4" />{{ pt('upNext.saveAs') }}</Button
        >
        <RouterLink
          :to="{ name: 'playlists-up-next' }"
          class="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >{{ pt('upNext.manage') }}</RouterLink
        >
      </div>
    </div>
    <p v-if="books.length === 0" class="text-sm text-muted-foreground">{{ pt('upNext.empty') }}</p>
    <ol v-else class="flex gap-3 overflow-x-auto pb-1">
      <li v-for="(book, index) in books" :key="book.id" class="w-20 shrink-0 sm:w-24">
        <RouterLink :to="{ name: 'book-detail', params: { bookId: book.id } }" class="block">
          <span class="relative block overflow-hidden rounded-md" :style="{ aspectRatio: '2/3' }">
            <BookCoverArtwork
              :src="coverUrl(book.id, 'thumbnail', book.coverVersion)"
              :has-cover="!!book.hasCover"
              :title="book.title"
              :author-line="book.authors.join(', ')"
              :seed="`book-${book.id}`"
              alt=""
              frame-aspect-ratio="2/3"
            />
            <span class="absolute left-1 top-1 rounded bg-background/80 px-1.5 text-[11px] tabular-nums">{{ index + 1 }}</span>
          </span>
          <span class="mt-1 block truncate text-xs">{{ book.title }}</span>
        </RouterLink>
      </li>
      <li v-if="more > 0" class="flex w-20 shrink-0 items-center justify-center text-xs text-muted-foreground sm:w-24">
        <RouterLink :to="{ name: 'playlists-up-next' }" class="hover:underline">{{ pt('upNext.more', { count: more }) }}</RouterLink>
      </li>
    </ol>
  </section>
</template>
