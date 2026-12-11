<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { BookOpen, CalendarClock, ChevronDown, ChevronUp, CircleCheck, GripVertical, Headphones, LoaderCircle, NotebookPen, Send, X } from '@lucide/vue'
import type { PlaylistFormat, PlaylistItemView } from '@bookorbit/types'
import BookCoverArtwork from '@/features/book/components/BookCoverArtwork.vue'
import BookCoverSurface from '@/features/book/components/BookCoverSurface.vue'
import { useCoverVersions } from '@/features/book/composables/useCoverVersions'
import { formatDate } from '@/i18n/formatters'
import { availableFormats, fileFor, readerLocation, resolveFormat } from '../lib/playlist-open'
import { splitLength } from '../lib/playlist-plan'
import { usePlaylistText } from '../i18n'

const props = defineProps<{
  item: PlaylistItemView
  index: number
  count: number
  editable: boolean
  selecting: boolean
  selected: boolean
  dragOver: boolean
  canRequest: boolean
  requesting: boolean
}>()

const emit = defineEmits<{
  moveUp: []
  moveDown: []
  remove: []
  toggleSelect: []
  update: [patch: { note?: string | null; dueDate?: string | null; format?: PlaylistFormat }]
  request: []
}>()

const pt = usePlaylistText()
const router = useRouter()
const { coverUrl } = useCoverVersions()

const editing = ref(false)
const noteDraft = ref(props.item.note ?? '')

const book = computed(() => props.item.book)
const formats = computed(() => (book.value ? availableFormats(book.value) : []))
const openAs = computed(() => (book.value ? resolveFormat(book.value, props.item.format) : null))
const authorLine = computed(() => book.value?.authors.join(', ') ?? props.item.wanted?.author ?? '')
const title = computed(() => book.value?.title ?? props.item.wanted?.title ?? '')
const length = computed(() => (props.item.durationSeconds ? splitLength(props.item.durationSeconds) : null))
const overdue = computed(() => !!props.item.dueDate && !props.item.finished && props.item.dueDate < new Date().toISOString().slice(0, 10))

function openDetails() {
  if (book.value) void router.push({ name: 'book-detail', params: { bookId: book.value.id } })
}

function open() {
  if (!book.value || !openAs.value) return openDetails()
  const file = fileFor(book.value, openAs.value)
  if (file) void router.push(readerLocation(book.value.id, file))
  else openDetails()
}

function rowClick() {
  if (props.selecting) emit('toggleSelect')
}

function setFormat(event: Event) {
  emit('update', { format: (event.target as HTMLSelectElement).value as PlaylistFormat })
}

function setDue(event: Event) {
  emit('update', { dueDate: (event.target as HTMLInputElement).value || null })
}

function saveNote() {
  const next = noteDraft.value.trim()
  if (next !== (props.item.note ?? '')) emit('update', { note: next || null })
}
</script>

<template>
  <div
    class="rounded-lg border bg-card/80 backdrop-blur-sm p-2 sm:p-3 transition-colors"
    :class="[selected ? 'border-primary ring-1 ring-primary/40' : 'border-border', dragOver ? 'ring-2 ring-primary/40' : '', item.finished ? 'opacity-75' : '']"
    data-testid="playlist-item"
    @click="rowClick"
  >
    <div class="flex items-center gap-3">
      <input
        v-if="selecting"
        type="checkbox"
        class="size-4 shrink-0 accent-[var(--primary)]"
        :checked="selected"
        :aria-label="pt('detail.selectRow', { title })"
        @click.stop="emit('toggleSelect')"
      />
      <span v-else-if="editable" class="hidden sm:flex cursor-grab text-muted-foreground" aria-hidden="true">
        <GripVertical class="size-4" />
      </span>
      <span class="w-7 shrink-0 text-center text-sm tabular-nums text-muted-foreground">{{ item.label || index + 1 }}</span>

      <BookCoverSurface
        v-if="book"
        tag="button"
        type="button"
        size="mini"
        :disable-spine="openAs === 'audiobook'"
        class="book-cover-surface--spine-fitted relative w-12 shrink-0 overflow-hidden rounded-sm"
        :style="{ aspectRatio: '2/3' }"
        :aria-label="title"
        @click.stop="openDetails"
      >
        <BookCoverArtwork
          :src="coverUrl(book.id, 'thumbnail', book.coverVersion)"
          :has-cover="!!book.hasCover"
          :title="book.title"
          :author-line="authorLine"
          :is-audio="openAs === 'audiobook'"
          :seed="`book-${book.id}`"
          alt=""
          frame-aspect-ratio="2/3"
        />
      </BookCoverSurface>
      <div v-else class="grid w-12 shrink-0 place-items-center rounded-sm border border-dashed text-muted-foreground" :style="{ aspectRatio: '2/3' }">
        <BookOpen class="size-4" />
      </div>

      <div class="min-w-0 flex-1">
        <button v-if="book" class="block max-w-full truncate text-start text-sm font-medium hover:underline" @click.stop="openDetails">{{ title }}</button>
        <p v-else class="truncate text-sm font-medium">{{ title }}</p>
        <p v-if="authorLine" class="truncate text-xs text-muted-foreground">{{ authorLine }}</p>
        <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span v-if="item.finished" class="flex items-center gap-1 text-primary"><CircleCheck class="size-3.5" />{{ pt('detail.finished') }}</span>
          <span v-if="!book" class="rounded bg-muted px-1.5 py-0.5">{{ item.wanted?.requestStatus ? pt('detail.requested') : pt('detail.wanted') }}</span>
          <span v-if="length">{{ pt('length', length) }}</span>
          <span v-if="item.dueDate" class="flex items-center gap-1" :class="overdue ? 'text-destructive' : ''">
            <CalendarClock class="size-3.5" />{{ formatDate(new Date(`${item.dueDate}T00:00:00`), { day: 'numeric', month: 'short' }) }}
          </span>
          <span v-if="item.note && !editing" class="flex min-w-0 items-center gap-1"><NotebookPen class="size-3.5 shrink-0" /><span class="truncate">{{ item.note }}</span></span>
        </div>
      </div>

      <div class="flex shrink-0 items-center gap-1" @click.stop>
        <select
          v-if="editable && formats.length > 1"
          class="hidden h-8 rounded-md border border-border bg-background px-1.5 text-xs sm:block"
          :value="item.format"
          :aria-label="pt('detail.format')"
          @change="setFormat"
        >
          <option value="auto">{{ pt('format.auto') }}</option>
          <option v-for="format in formats" :key="format" :value="format">{{ pt(`format.${format}`) }}</option>
        </select>
        <button
          v-if="book"
          class="flex h-8 items-center gap-1.5 rounded-md bg-primary/90 px-2.5 text-xs font-medium text-primary-foreground hover:bg-primary"
          data-testid="playlist-item-open"
          @click="open"
        >
          <Headphones v-if="openAs === 'audiobook'" class="size-3.5" />
          <BookOpen v-else class="size-3.5" />
          <span class="hidden sm:inline">{{ openAs === 'audiobook' ? pt('detail.listen') : pt('detail.read') }}</span>
        </button>
        <button
          v-else-if="canRequest && !item.wanted?.requestId"
          class="flex h-8 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs font-medium hover:bg-muted disabled:opacity-60"
          :disabled="requesting"
          data-testid="playlist-item-request"
          @click="emit('request')"
        >
          <LoaderCircle v-if="requesting" class="size-3.5 animate-spin motion-reduce:animate-none" />
          <Send v-else class="size-3.5" />
          {{ pt('detail.request') }}
        </button>
        <template v-if="editable && !selecting">
          <button
            class="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            :aria-label="pt('detail.editRow')"
            :title="pt('detail.editRow')"
            @click="editing = !editing"
          >
            <NotebookPen class="size-4" />
          </button>
          <button
            class="hidden sm:flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
            :aria-label="pt('detail.moveUp')"
            :disabled="index === 0"
            @click="emit('moveUp')"
          >
            <ChevronUp class="size-4" />
          </button>
          <button
            class="hidden sm:flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
            :aria-label="pt('detail.moveDown')"
            :disabled="index === count - 1"
            @click="emit('moveDown')"
          >
            <ChevronDown class="size-4" />
          </button>
          <button
            class="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            :aria-label="pt('detail.remove')"
            :title="pt('detail.remove')"
            @click="emit('remove')"
          >
            <X class="size-4" />
          </button>
        </template>
      </div>
    </div>

    <div v-if="editing" class="mt-3 grid gap-2 border-t border-border pt-3 sm:grid-cols-[1fr_auto]" @click.stop>
      <textarea
        v-model="noteDraft"
        rows="2"
        maxlength="2000"
        class="w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm"
        :placeholder="pt('detail.notePlaceholder')"
        @blur="saveNote"
      />
      <div class="flex flex-col gap-2">
        <label class="flex items-center gap-2 text-xs text-muted-foreground">
          {{ pt('detail.dueDate') }}
          <input type="date" class="h-8 rounded-md border border-border bg-background px-2 text-sm text-foreground" :value="item.dueDate ?? ''" @change="setDue" />
        </label>
        <select
          v-if="formats.length > 1"
          class="h-8 rounded-md border border-border bg-background px-1.5 text-xs sm:hidden"
          :value="item.format"
          :aria-label="pt('detail.format')"
          @change="setFormat"
        >
          <option value="auto">{{ pt('format.auto') }}</option>
          <option v-for="format in formats" :key="format" :value="format">{{ pt(`format.${format}`) }}</option>
        </select>
      </div>
    </div>
  </div>
</template>
