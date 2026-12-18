<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { onKeyStroke, useMediaQuery } from '@vueuse/core'
import { X } from '@lucide/vue'
import ReaderBottomSheet from '@/features/reader/shared/components/ReaderBottomSheet.vue'
import type { ReaderSheetSnap } from '@/features/reader/shared/components/ReaderBottomSheet.vue'
import type { WordPopupController } from '../composables/useWordPopup'
import WordPopupBody from './WordPopupBody.vue'
import { useWordsI18n } from '../i18n'

const props = defineProps<{ popup: WordPopupController }>()
const { wt } = useWordsI18n()

const CARD_WIDTH = 384
const GAP = 12
const MARGIN = 8

/** Phones get a bottom sheet; wider screens a card beside the word. */
const isPhone = useMediaQuery('(max-width: 639px)')
const card = ref<HTMLElement | null>(null)
const cardHeight = ref(360)

watch(
  () => [props.popup.open.value, props.popup.loading.value],
  async () => {
    await nextTick()
    cardHeight.value = card.value?.offsetHeight ?? cardHeight.value
  },
)

const cardStyle = computed(() => {
  const anchor = props.popup.target.value?.anchor
  if (!anchor) return {}
  const width = Math.min(CARD_WIDTH, window.innerWidth - MARGIN * 2)
  const left = Math.max(MARGIN, Math.min(anchor.x - width / 2, window.innerWidth - width - MARGIN))
  const below = anchor.bottom + GAP
  const fitsBelow = below + cardHeight.value <= window.innerHeight - MARGIN
  const top = fitsBelow ? below : Math.max(MARGIN, anchor.top - GAP - cardHeight.value)
  return { left: `${left}px`, top: `${top}px`, width: `${width}px`, maxHeight: `${window.innerHeight - MARGIN * 2}px` }
})

const snap = ref<ReaderSheetSnap>('peek')

onKeyStroke('Escape', () => {
  if (props.popup.open.value) props.popup.close()
})

function handleClose() {
  props.popup.close()
}

function handleSheetOpen(open: boolean) {
  if (!open) props.popup.close()
}

function handleSnap(next: ReaderSheetSnap) {
  snap.value = next
}
</script>

<template>
  <ReaderBottomSheet
    v-if="isPhone"
    :open="popup.open.value"
    :label="wt('title')"
    :snap="snap"
    @update:open="handleSheetOpen"
    @update:snap="handleSnap"
  >
    <div class="overflow-y-auto px-4 pb-[max(1rem,env(safe-area-inset-bottom))]" data-testid="word-popup">
      <WordPopupBody :popup="popup" />
    </div>
  </ReaderBottomSheet>
  <Teleport v-else to="body">
    <div
      v-if="popup.open.value"
      ref="card"
      role="dialog"
      :aria-label="wt('title')"
      class="fixed z-[61] overflow-y-auto rounded-xl border border-border bg-card p-4 text-card-foreground shadow-2xl"
      :style="cardStyle"
      data-testid="word-popup"
    >
      <button
        type="button"
        class="absolute right-2 top-2 flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
        :aria-label="wt('close')"
        @click="handleClose"
      >
        <X :size="16" />
      </button>
      <WordPopupBody :popup="popup" />
    </div>
  </Teleport>
</template>
