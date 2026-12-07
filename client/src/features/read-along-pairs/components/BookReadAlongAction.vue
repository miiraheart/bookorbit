<script setup lang="ts">
import { computed, ref, toRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { BookHeadphones } from '@lucide/vue'
import type { BookDetail } from '@bookorbit/types'

import { BOOK_SUGGESTED_ACTION_CLASS } from '@/features/book/lib/book-action-class'
import ReadAloudSparkles from '@/features/read-aloud/components/ReadAloudSparkles.vue'
import PairEbookSheet from './PairEbookSheet.vue'
import { useBookReadAlongAction } from '../composables/useBookReadAlongAction'
import type { PairTarget } from '../composables/usePairCandidates'
import { readAlongMarkKey } from '../i18n'

/** The book page's single read-along control: open it, create it, or pair the book with its other format. */
const props = defineProps<{ book: BookDetail; invite: boolean }>()
const emit = defineEmits<{ create: [] }>()

const { t } = useI18n()
const router = useRouter()
const { step, reload } = useBookReadAlongAction(toRef(props, 'book'), toRef(props, 'invite'))
const sheetOpen = ref(false)
/** The pair the sheet was opened for, kept while it is open even after pairing changes the step. */
const sheetTarget = ref<{ audiobookId: number; preselect: PairTarget | null } | null>(null)

const label = (key: Parameters<typeof readAlongMarkKey>[0]) => t(readAlongMarkKey(key))
const pairHint = computed(() =>
  step.value.kind === 'pair' && step.value.partner === 'ebook' ? label('pairHintEbook') : label('pairHintAudiobook'),
)
const buttonClass =
  'flex h-9 w-full items-center justify-center gap-2 rounded-md border px-3 text-sm font-medium text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

function handleCreate(): void {
  emit('create')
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
  void router.push({ name: 'book-detail', params: { bookId }, query: { tab: 'files', readAloud: 'create' } })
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
  >
    <BookHeadphones class="size-4 text-primary" aria-hidden="true" />
    {{ label('readAlong') }}
  </RouterLink>
  <RouterLink
    v-else-if="step.kind === 'create' && step.to"
    :to="step.to"
    data-test="read-along-action"
    data-step="create"
    :class="[buttonClass, 'border-dashed border-primary/60 hover:bg-primary/10']"
    :title="label('createReadAlongHint')"
  >
    <ReadAloudSparkles class="size-4 text-primary" />
    {{ label('createReadAlong') }}
  </RouterLink>
  <button
    v-else-if="step.kind === 'create'"
    type="button"
    data-test="read-along-action"
    data-step="create"
    :class="[buttonClass, 'border-dashed border-primary/60 hover:bg-primary/10']"
    :title="label('createReadAlongHint')"
    @click="handleCreate"
  >
    <ReadAloudSparkles class="size-4 text-primary" />
    {{ label('createReadAlong') }}
  </button>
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
  <PairEbookSheet
    v-if="sheetTarget"
    v-model:open="sheetOpen"
    :book-id="sheetTarget.audiobookId"
    :title="null"
    :preselect="sheetTarget.preselect"
    @changed="handleChanged"
    @regenerate="handleRegenerate"
  />
</template>
