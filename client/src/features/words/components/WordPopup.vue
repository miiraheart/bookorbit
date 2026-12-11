<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { onKeyStroke, useMediaQuery } from '@vueuse/core'
import { X } from '@lucide/vue'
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

onKeyStroke('Escape', () => {
  if (props.popup.open.value) props.popup.close()
})
</script>

<template>
  <Teleport to="body">
    <template v-if="popup.open.value">
      <div v-if="isPhone" class="fixed inset-0 z-[60] bg-black/30" aria-hidden="true" @click="popup.close()" />
      <div
        ref="card"
        role="dialog"
        :aria-label="wt('title')"
        class="fixed z-[61] overflow-y-auto border border-border bg-card p-4 text-card-foreground shadow-2xl"
        :class="isPhone ? 'inset-x-0 bottom-0 max-h-[80vh] rounded-t-2xl pb-[max(1rem,env(safe-area-inset-bottom))]' : 'rounded-xl'"
        :style="isPhone ? {} : cardStyle"
        data-testid="word-popup"
      >
        <div v-if="isPhone" class="mx-auto -mt-1 mb-2 h-1 w-10 rounded-full bg-muted" aria-hidden="true" />
        <button
          type="button"
          class="absolute right-2 top-2 flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
          :aria-label="wt('close')"
          @click="popup.close()"
        >
          <X :size="16" />
        </button>
        <WordPopupBody :popup="popup" />
      </div>
    </template>
  </Teleport>
</template>
