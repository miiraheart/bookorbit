<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { BookOpen, ChevronDown, ChevronUp, GripVertical, Headphones, X } from '@lucide/vue'
import { getPrimaryBookFile, isAudioFormat, READER_OPENABLE_FORMATS, type BookCard } from '@bookorbit/types'
import BookCoverArtwork from '@/features/book/components/BookCoverArtwork.vue'
import BookCoverSurface from '@/features/book/components/BookCoverSurface.vue'
import { useCoverVersions } from '@/features/book/composables/useCoverVersions'

const props = defineProps<{
  book: BookCard
  index: number
  count: number
  dragOver: boolean
}>()

const emit = defineEmits<{
  moveUp: []
  moveDown: []
  remove: []
}>()

const { t } = useI18n()
const router = useRouter()
const { coverUrl } = useCoverVersions()

const isFirst = computed(() => props.index === 0)
const coverSrc = computed(() => coverUrl(props.book.id, 'thumbnail', props.book.coverVersion))
const primaryFile = computed(() => {
  const file = getPrimaryBookFile(props.book.files ?? [])
  return file?.format && READER_OPENABLE_FORMATS.has(file.format.toLowerCase()) ? file : null
})
const isAudio = computed(() => !!primaryFile.value?.format && isAudioFormat(primaryFile.value.format))
const authorLine = computed(() => props.book.authors?.join(', ') ?? '')

function openDetails() {
  void router.push({ name: 'book-detail', params: { bookId: props.book.id } })
}

function openPrimary() {
  const file = primaryFile.value
  if (!file) return openDetails()
  void router.push({ name: 'reader', params: { bookId: props.book.id, fileId: file.id }, query: { format: file.format ?? 'epub' } })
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
</script>

<template>
  <div
    class="flex items-center gap-3 rounded-lg border bg-card p-2 sm:p-3 transition-colors"
    :class="[isFirst ? 'border-primary/50 bg-primary/5' : 'border-border', dragOver ? 'ring-2 ring-primary/40' : '']"
    :data-testid="isFirst ? 'next-up-first' : 'next-up-row'"
  >
    <span class="hidden sm:flex cursor-grab text-muted-foreground" :title="t('book.nextUpPage.dragHandle')" aria-hidden="true">
      <GripVertical class="size-4" />
    </span>
    <span class="w-6 shrink-0 text-center text-sm tabular-nums text-muted-foreground">{{ index + 1 }}</span>
    <BookCoverSurface
      tag="button"
      type="button"
      size="mini"
      :disable-spine="isAudio"
      class="book-cover-surface--spine-fitted relative w-12 shrink-0 overflow-hidden rounded-sm"
      :style="{ aspectRatio: '2/3' }"
      :aria-label="book.title ?? ''"
      data-testid="next-up-cover"
      @click="openDetails"
    >
      <BookCoverArtwork
        :src="coverSrc"
        :has-cover="!!book.hasCover"
        :title="book.title"
        :author-line="authorLine"
        :is-audio="isAudio"
        :seed="`book-${book.id}`"
        alt=""
        frame-aspect-ratio="2/3"
      />
    </BookCoverSurface>
    <div class="flex min-w-0 flex-1 flex-col items-start gap-1.5 sm:flex-row sm:items-center sm:gap-3" data-testid="next-up-main">
      <div class="w-full min-w-0 sm:w-auto sm:flex-1">
        <p v-if="isFirst" class="text-[11px] font-semibold uppercase tracking-wide text-primary">{{ t('book.nextUpPage.upNext') }}</p>
        <button
          data-testid="next-up-title"
          class="block max-w-full text-start text-sm font-medium break-words hover:underline max-sm:line-clamp-2 sm:truncate"
          @click="openDetails"
        >{{ book.title }}</button>
        <p v-if="authorLine" class="truncate text-xs text-muted-foreground">{{ authorLine }}</p>
      </div>
      <button
        v-if="isFirst"
        class="flex h-8 shrink-0 items-center gap-2 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90 transition-colors sm:h-9"
        data-testid="next-up-open"
        @click="openPrimary"
      >
        <Headphones v-if="isAudio" class="size-4" />
        <BookOpen v-else class="size-4" />
        {{ isAudio ? t('book.nextUpPage.listen') : t('book.nextUpPage.read') }}
      </button>
    </div>
    <div class="flex shrink-0 items-center">
      <button
        class="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30 transition-colors"
        :aria-label="t('book.nextUpPage.moveUp')"
        :title="t('book.nextUpPage.moveUp')"
        :disabled="index === 0"
        data-testid="next-up-move-up"
        @click="handleMoveUp"
      >
        <ChevronUp class="size-4" />
      </button>
      <button
        class="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30 transition-colors"
        :aria-label="t('book.nextUpPage.moveDown')"
        :title="t('book.nextUpPage.moveDown')"
        :disabled="index === count - 1"
        data-testid="next-up-move-down"
        @click="handleMoveDown"
      >
        <ChevronDown class="size-4" />
      </button>
      <button
        class="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-colors"
        :aria-label="t('book.nextUpPage.remove')"
        :title="t('book.nextUpPage.remove')"
        data-testid="next-up-remove"
        @click="handleRemove"
      >
        <X class="size-4" />
      </button>
    </div>
  </div>
</template>
