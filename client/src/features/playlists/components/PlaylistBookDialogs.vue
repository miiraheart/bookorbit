<script setup lang="ts">
import { ref } from 'vue'
import type { BookCard } from '@bookorbit/types'
import BookQuickView from '@/features/book/components/BookQuickView.vue'
import DeleteBookDialog from '@/features/book/components/DeleteBookDialog.vue'
import { useDeleteBook } from '@/features/book/composables/useDeleteBook'
import AddToCollectionSheet from '@/features/collection/components/AddToCollectionSheet.vue'

export type PlaylistBookAction = 'quick-view' | 'add-to-collection' | 'move-to-library' | 'delete'

/** The sheets a playlist's book rows and cards open, the set the dashboard shelves mount. */
const emit = defineEmits<{ deleted: [bookId: number] }>()

const quickViewBookId = ref<number | null>(null)
const quickViewOpen = ref(false)
const collectionBookId = ref<number | null>(null)
const collectionOpen = ref(false)

const { pendingId, deleting, editions, promptDelete, cancelDelete, confirmDelete } = useDeleteBook((id) => emit('deleted', id))

function handle(book: BookCard, action: PlaylistBookAction) {
  if (action === 'quick-view') {
    quickViewBookId.value = book.id
    quickViewOpen.value = true
  } else if (action === 'add-to-collection') {
    collectionBookId.value = book.id
    collectionOpen.value = true
  } else if (action === 'delete') {
    promptDelete(book.id, book)
  }
}

function setQuickViewOpen(open: boolean) {
  quickViewOpen.value = open
}

function setCollectionOpen(open: boolean) {
  collectionOpen.value = open
}

defineExpose({ handle })
</script>

<template>
  <BookQuickView :book-id="quickViewBookId" :open="quickViewOpen" @update:open="setQuickViewOpen" />
  <AddToCollectionSheet
    :open="collectionOpen"
    :selection-payload="{ bookIds: collectionBookId ? [collectionBookId] : [] }"
    :selected-count="collectionBookId ? 1 : 0"
    @update:open="setCollectionOpen"
  />
  <DeleteBookDialog :open="pendingId !== null" :deleting="deleting" :editions="editions" @confirm="confirmDelete" @cancel="cancelDelete" />
</template>
