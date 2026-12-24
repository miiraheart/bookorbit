<script setup lang="ts">
import { computed } from 'vue'
import BookCoverArtwork from '@/features/book/components/BookCoverArtwork.vue'
import { useCoverVersions } from '@/features/book/composables/useCoverVersions'

const props = defineProps<{ bookId: number; title?: string | null }>()

const { coverUrl } = useCoverVersions()
const src = computed(() => coverUrl(props.bookId, 'thumbnail'))
</script>

<template>
  <span class="relative flex shrink-0 overflow-hidden rounded-xs border border-border bg-muted">
    <BookCoverArtwork :src="src" :has-cover="true" :title="title ?? null" :alt="title ?? ''" :seed="String(bookId)" mode="fill-crop" :spine="false" />
  </span>
</template>
