<script setup lang="ts">
import BookCoverArtwork from '@/features/book/components/BookCoverArtwork.vue'

const props = withDefaults(
  defineProps<{
    /** A book without a cover, or one deleted since, answers the thumbnail with an error: the placeholder then shows. */
    src: string | null
    /** Sizing lives with the caller: a card and a list row differ. */
    class?: string
  }>(),
  { class: '' },
)
</script>

<template>
  <span class="relative block shrink-0 overflow-hidden rounded-md border border-border bg-muted" :class="props.class" aria-hidden="true">
    <BookCoverArtwork :src="src" :has-cover="src !== null" :title="null" :seed="src ?? 'job'" mode="fill-crop" :spine="false" />
  </span>
</template>
