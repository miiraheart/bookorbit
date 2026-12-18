<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { BookHeadphones } from '@lucide/vue'
import type { BookCard, BookDetail } from '@bookorbit/types'

import BookMediaMarks from '@/features/book/components/BookMediaMarks.vue'
import { BOOK_SUGGESTED_ACTION_CLASS } from '@/features/book/lib/book-action-class'
import ReadAloudSparkles from '@/features/read-aloud/components/ReadAloudSparkles.vue'
import { useReadAloudInvite } from '@/features/read-aloud/composables/useReadAloudInvite'
import PairEbookSheet from './PairEbookSheet.vue'
import { readAlongCreateRoute, useBookReadAlongAction } from '../composables/useBookReadAlongAction'
import type { PairTarget } from '../composables/usePairCandidates'
import { readAlongMarkKey } from '../i18n'
import { readAlongSubjectOfBook, readAlongSubjectOfCards } from '../lib/read-along-subject'

/**
 * A book's single read-along control, the same on every surface that shows one book: open it,
 * create it, or pair the ebook with its audiobook. It reads a book page's record (`book`) or a
 * Goodreads row's copies (`cards`). `invite` is the page's own answer to whether the book can make
 * a read-along now; without it the control asks for the record itself.
 */
const props = withDefaults(defineProps<{ book?: BookDetail; cards?: BookCard[]; invite?: boolean }>(), {
  book: undefined,
  cards: () => [],
  invite: undefined,
})
const emit = defineEmits<{ navigate: [] }>()

const { t } = useI18n()
const router = useRouter()
const subject = computed(() => (props.book ? readAlongSubjectOfBook(props.book) : readAlongSubjectOfCards(props.cards)))
const inviteRecord = computed(() => {
  if (props.book) return props.book
  const { audio, ebook } = subject.value
  return audio ?? ebook
})
// Whether the page answers the invite is fixed for the life of the control.
const ownInvite = props.invite === undefined ? useReadAloudInvite(inviteRecord).invite : null
const inviteBookId = computed(() => ((ownInvite?.value ?? props.invite) && inviteRecord.value ? inviteRecord.value.id : null))
const { step, stateRecord, reload } = useBookReadAlongAction(subject, inviteBookId)
const sheetOpen = ref(false)
/** The pair the sheet was opened for, kept while it is open even after pairing changes the step. */
const sheetTarget = ref<{ audiobookId: number; preselect: PairTarget | null } | null>(null)
const sheetTitle = computed(() => props.cards.find((card) => card.id === sheetTarget.value?.audiobookId)?.title ?? null)

const label = (key: Parameters<typeof readAlongMarkKey>[0]) => t(readAlongMarkKey(key))
const pairHint = computed(() => (step.value.kind === 'pair' && step.value.partner === 'ebook' ? label('pairHintEbook') : label('pairHintAudiobook')))
const buttonClass =
  'flex h-9 w-full items-center justify-center gap-2 rounded-md border px-3 text-sm font-medium text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

/** A click that opens the link in another tab or window leaves this view where it is. */
function handleNavigate(event: MouseEvent): void {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
  emit('navigate')
}

function handlePair(): void {
  if (step.value.kind !== 'pair') return
  sheetTarget.value = { audiobookId: step.value.audiobookId, preselect: step.value.preselect }
  sheetOpen.value = true
}

function handleChanged(): void {
  void reload()
}

function handleRegenerate(bookId: number): void {
  void router.push(readAlongCreateRoute(bookId))
  emit('navigate')
}
</script>

<template>
  <RouterLink
    v-if="step.kind === 'open'"
    :to="step.to"
    data-test="read-along-action"
    data-step="open"
    :class="[buttonClass, 'border-primary/50 bg-primary/10 hover:bg-primary/20']"
    :title="label('readAlongHint')"
    @click="handleNavigate"
  >
    <BookHeadphones class="size-4 text-primary" aria-hidden="true" />
    {{ label('readAlong') }}
  </RouterLink>
  <RouterLink
    v-else-if="step.kind === 'create'"
    :to="step.to"
    data-test="read-along-action"
    data-step="create"
    :class="[buttonClass, 'border-dashed border-primary/60 hover:bg-primary/10']"
    :title="label('createReadAlongHint')"
    @click="handleNavigate"
  >
    <ReadAloudSparkles class="size-4 text-primary" />
    {{ label('createReadAlong') }}
  </RouterLink>
  <div v-else-if="step.kind === 'pair'">
    <button
      type="button"
      data-test="read-along-action"
      data-step="pair"
      :class="BOOK_SUGGESTED_ACTION_CLASS"
      :title="label('pairHintBook')"
      @click="handlePair"
    >
      <BookHeadphones :size="15" class="relative z-10 text-primary" aria-hidden="true" />
      <span class="relative z-10">{{ label('setUpReadAlong') }}</span>
    </button>
    <p class="mt-1.5 text-[11px] leading-snug text-muted-foreground" data-test="read-along-pair-hint">{{ pairHint }}</p>
  </div>
  <BookMediaMarks v-else-if="stateRecord" :book="stateRecord" state-only />
  <PairEbookSheet
    v-if="sheetTarget"
    v-model:open="sheetOpen"
    :book-id="sheetTarget.audiobookId"
    :title="sheetTitle"
    :preselect="sheetTarget.preselect"
    @changed="handleChanged"
    @regenerate="handleRegenerate"
  />
</template>
