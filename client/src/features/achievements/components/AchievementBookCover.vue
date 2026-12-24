<script setup lang="ts">
import { computed } from 'vue'
import BookCoverArtwork from '@/features/book/components/BookCoverArtwork.vue'
import { useCoverVersions } from '@/features/book/composables/useCoverVersions'

const props = defineProps<{
  bookId: number
}>()

const { coverUrl } = useCoverVersions()
const src = computed(() => coverUrl(props.bookId, 'thumbnail'))
</script>

<template>
  <span class="relative flex aspect-[2/3] shrink-0 overflow-hidden rounded-[3px] border border-border bg-muted" aria-hidden="true">
    <BookCoverArtwork :src="src" :has-cover="true" :title="null" :seed="String(bookId)" mode="fill-crop" :spine="false" />
  </span>
</template>
