<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { ListEnd, ListMinus, ListStart } from '@lucide/vue'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useNextUp } from '../composables/useNextUp'

const props = defineProps<{ bookId: number }>()

const { t } = useI18n()
const nextUp = useNextUp()

const queued = computed(() => nextUp.isQueued(props.bookId))

onMounted(() => {
  void nextUp.ensureLoaded()
})

function handleAdd() {
  void nextUp.add({ bookIds: [props.bookId] }, 'end')
}

function handlePlayNext() {
  void nextUp.add({ bookIds: [props.bookId] }, 'next')
}

function handleRemove() {
  void nextUp.remove([props.bookId])
}
</script>

<template>
  <DropdownMenuItem data-testid="book-menu-play-next" @click="handlePlayNext">
    <ListStart class="size-4 mr-2" />
    {{ t('book.actions.playNext') }}
  </DropdownMenuItem>
  <DropdownMenuItem v-if="queued" data-testid="book-menu-remove-from-next-up" @click="handleRemove">
    <ListMinus class="size-4 mr-2" />
    {{ t('book.actions.removeFromNextUp') }}
  </DropdownMenuItem>
  <DropdownMenuItem v-else data-testid="book-menu-add-to-next-up" @click="handleAdd">
    <ListEnd class="size-4 mr-2" />
    {{ t('book.actions.addToNextUp') }}
  </DropdownMenuItem>
</template>
