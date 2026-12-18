<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  BookOpen,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  CircleCheck,
  GripVertical,
  Headphones,
  LoaderCircle,
  NotebookPen,
  Send,
  X,
} from '@lucide/vue'
import type { BookCard, PlaylistFormat, PlaylistItemView } from '@bookorbit/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import BookCoverPlaceholder from '@/features/book/components/BookCoverPlaceholder.vue'
import BookListRow from '@/features/book/components/BookListRow.vue'
import { formatDate } from '@/i18n/formatters'
import { availableFormats, fileFor, readerLocation, resolveFormat } from '../lib/playlist-open'
import { splitLength } from '../lib/playlist-plan'
import { usePlaylistText } from '../i18n'
import type { PlaylistBookAction } from './PlaylistBookDialogs.vue'

/** A playlist row: the library's book row with the position, the list's facts and its controls; a wanted row for a book the library lacks. */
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
  action: [book: BookCard, action: PlaylistBookAction]
}>()

const pt = usePlaylistText()
const router = useRouter()

const editing = ref(false)
const noteDraft = ref(props.item.note ?? '')

const book = computed(() => props.item.book)
const formats = computed(() => (book.value ? availableFormats(book.value) : []))
const openAs = computed(() => (book.value ? resolveFormat(book.value, props.item.format) : null))
const wantedTitle = computed(() => props.item.wanted?.title ?? '')
const wantedAuthor = computed(() => props.item.wanted?.author ?? '')
const length = computed(() => (props.item.durationSeconds ? splitLength(props.item.durationSeconds) : null))
const overdue = computed(() => !!props.item.dueDate && !props.item.finished && props.item.dueDate < new Date().toISOString().slice(0, 10))
const dueLabel = computed(() =>
  props.item.dueDate ? formatDate(new Date(`${props.item.dueDate}T00:00:00`), { day: 'numeric', month: 'short' }) : '',
)
const position = computed(() => props.item.label || String(props.index + 1))

function handleOpen() {
  if (!book.value) return
  const file = openAs.value ? fileFor(book.value, openAs.value) : null
  if (file) void router.push(readerLocation(book.value.id, file))
  else void router.push({ name: 'book-detail', params: { bookId: book.value.id } })
}

function handleSelect() {
  emit('toggleSelect')
}

function handleWantedClick() {
  if (props.selecting) emit('toggleSelect')
}

function handleAction(action: PlaylistBookAction) {
  if (book.value) emit('action', book.value, action)
}

function handleFormat(value: string | number) {
  emit('update', { format: String(value) as PlaylistFormat })
}

function handleDue(event: Event) {
  emit('update', { dueDate: (event.target as HTMLInputElement).value || null })
}

function handleSaveNote() {
  const next = noteDraft.value.trim()
  if (next !== (props.item.note ?? '')) emit('update', { note: next || null })
}

function handleToggleEdit() {
  editing.value = !editing.value
}

function handleMoveUp() {
  emit('moveUp')
}

function handleMoveDown() {
  emit('moveDown')
}

function handleRemove() {
  emit('remove')
}

function handleRequest() {
  emit('request')
}
</script>

<template>
  <div
    class="rounded-lg transition-colors"
    :class="[dragOver ? 'ring-2 ring-primary/40' : '', item.finished ? 'opacity-75' : '']"
    data-testid="playlist-item"
  >
    <BookListRow v-if="book" :book="book" :selection-mode="selecting" :selected="selected" @select="handleSelect" @action="handleAction">
      <template #lead>
        <span v-if="editable && !selecting" class="hidden cursor-grab text-muted-foreground sm:flex" aria-hidden="true"
          ><GripVertical class="size-4"
        /></span>
        <span class="w-7 shrink-0 text-center text-sm tabular-nums text-muted-foreground" data-testid="playlist-item-position">{{ position }}</span>
      </template>
      <template #facts>
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span v-if="item.finished" class="flex items-center gap-1 text-primary"><CircleCheck class="size-3.5" />{{ pt('detail.finished') }}</span>
          <span v-if="length">{{ pt('length', length) }}</span>
          <span v-if="item.dueDate" class="flex items-center gap-1" :class="overdue ? 'text-destructive' : ''"
            ><CalendarClock class="size-3.5" />{{ dueLabel }}</span
          >
          <span v-if="item.note && !editing" class="flex min-w-0 items-center gap-1"
            ><NotebookPen class="size-3.5 shrink-0" /><span class="truncate">{{ item.note }}</span></span
          >
        </div>
      </template>
      <template #actions>
        <Select
          v-if="editable && formats.length > 1"
          class="hidden h-8 w-auto text-xs sm:block"
          :model-value="item.format"
          :aria-label="pt('detail.format')"
          @update:model-value="handleFormat"
        >
          <option value="auto">{{ pt('format.auto') }}</option>
          <option v-for="format in formats" :key="format" :value="format">{{ pt(`format.${format}`) }}</option>
        </Select>
        <Button size="sm" class="h-8" data-testid="playlist-item-open" @click="handleOpen">
          <Headphones v-if="openAs === 'audiobook'" class="size-3.5" />
          <BookOpen v-else class="size-3.5" />
          <span class="hidden sm:inline">{{ openAs === 'audiobook' ? pt('detail.listen') : pt('detail.read') }}</span>
        </Button>
        <template v-if="editable">
          <Button
            variant="ghost"
            size="icon"
            class="size-8"
            :aria-label="pt('detail.editRow')"
            :title="pt('detail.editRow')"
            @click="handleToggleEdit"
            ><NotebookPen class="size-4"
          /></Button>
          <Button
            variant="ghost"
            size="icon"
            class="hidden size-8 sm:inline-flex"
            :aria-label="pt('detail.moveUp')"
            :disabled="index === 0"
            @click="handleMoveUp"
            ><ChevronUp class="size-4"
          /></Button>
          <Button
            variant="ghost"
            size="icon"
            class="hidden size-8 sm:inline-flex"
            :aria-label="pt('detail.moveDown')"
            :disabled="index === count - 1"
            @click="handleMoveDown"
            ><ChevronDown class="size-4"
          /></Button>
          <Button
            variant="ghost"
            size="icon"
            class="size-8 hover:text-destructive"
            :aria-label="pt('detail.remove')"
            :title="pt('detail.remove')"
            @click="handleRemove"
            ><X class="size-4"
          /></Button>
        </template>
      </template>
    </BookListRow>

    <div
      v-else
      class="flex items-center gap-3 rounded-md px-2 py-3"
      :class="[selected ? 'bg-primary/8 ring-1 ring-primary/30' : '', selecting ? 'cursor-pointer select-none' : '']"
      :aria-selected="selecting ? selected : undefined"
      data-testid="playlist-item-wanted"
      @click="handleWantedClick"
    >
      <span class="w-7 shrink-0 text-center text-sm tabular-nums text-muted-foreground">{{ position }}</span>
      <div class="relative w-16 shrink-0 overflow-hidden rounded-xs" :style="{ aspectRatio: '2/3' }">
        <BookCoverPlaceholder :title="wantedTitle" :author-line="wantedAuthor" :seed="`wanted-${item.id ?? index}`" />
      </div>
      <div class="flex min-w-0 flex-1 flex-col gap-0.5">
        <span class="truncate text-sm font-medium text-foreground">{{ wantedTitle }}</span>
        <span v-if="wantedAuthor" class="truncate text-xs text-muted-foreground">{{ wantedAuthor }}</span>
        <Badge variant="secondary" class="w-fit">{{ item.wanted?.requestStatus ? pt('detail.requested') : pt('detail.wanted') }}</Badge>
      </div>
      <div class="flex shrink-0 items-center gap-1" @click.stop>
        <Button
          v-if="canRequest && !item.wanted?.requestId"
          variant="outline"
          size="sm"
          class="h-8"
          :disabled="requesting"
          data-testid="playlist-item-request"
          @click="handleRequest"
        >
          <LoaderCircle v-if="requesting" class="size-3.5 animate-spin motion-reduce:animate-none" />
          <Send v-else class="size-3.5" />
          {{ pt('detail.request') }}
        </Button>
        <Button
          v-if="editable && !selecting"
          variant="ghost"
          size="icon"
          class="size-8 hover:text-destructive"
          :aria-label="pt('detail.remove')"
          @click="handleRemove"
          ><X class="size-4"
        /></Button>
      </div>
    </div>

    <div v-if="editing && book" class="mx-2 mb-2 grid gap-2 border-t border-border pt-3 sm:grid-cols-[1fr_auto]">
      <Textarea v-model="noteDraft" rows="2" maxlength="2000" :placeholder="pt('detail.notePlaceholder')" @blur="handleSaveNote" />
      <div class="flex flex-col gap-2">
        <label class="flex items-center gap-2 text-xs text-muted-foreground">
          {{ pt('detail.dueDate') }}
          <Input type="date" class="h-8 w-auto" :model-value="item.dueDate ?? ''" @change="handleDue" />
        </label>
        <Select
          v-if="formats.length > 1"
          class="h-8 text-xs sm:hidden"
          :model-value="item.format"
          :aria-label="pt('detail.format')"
          @update:model-value="handleFormat"
        >
          <option value="auto">{{ pt('format.auto') }}</option>
          <option v-for="format in formats" :key="format" :value="format">{{ pt(`format.${format}`) }}</option>
        </Select>
      </div>
    </div>
  </div>
</template>
