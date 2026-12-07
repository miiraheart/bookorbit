<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { ListEnd, ListMinus, ListStart } from '@lucide/vue'
import { useNextUp } from '../composables/useNextUp'

const props = defineProps<{ bookId: number }>()
const emit = defineEmits<{ done: [] }>()

const { t } = useI18n()
const nextUp = useNextUp()

const queued = computed(() => nextUp.isQueued(props.bookId))

const ITEM_CLASS = 'flex w-full items-center gap-2 px-2 py-1.5 text-start rounded-xs text-sm text-foreground hover:bg-muted transition-colors'

onMounted(() => {
  void nextUp.ensureLoaded()
})

function handlePlayNext() {
  emit('done')
  void nextUp.add({ bookIds: [props.bookId] }, 'next')
}

function handleAdd() {
  emit('done')
  void nextUp.add({ bookIds: [props.bookId] }, 'end')
}

function handleRemove() {
  emit('done')
  void nextUp.remove([props.bookId])
}
</script>

<template>
  <button :class="ITEM_CLASS" data-testid="detail-play-next" @click="handlePlayNext">
    <ListStart class="size-3.5 shrink-0" />
    {{ t('book.actions.playNext') }}
  </button>
  <button v-if="queued" :class="ITEM_CLASS" data-testid="detail-remove-from-next-up" @click="handleRemove">
    <ListMinus class="size-3.5 shrink-0" />
    {{ t('book.actions.removeFromNextUp') }}
  </button>
  <button v-else :class="ITEM_CLASS" data-testid="detail-add-to-next-up" @click="handleAdd">
    <ListEnd class="size-3.5 shrink-0" />
    {{ t('book.actions.addToNextUp') }}
  </button>
</template>
