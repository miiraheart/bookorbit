<script setup lang="ts">
import BookCoverArtwork from './BookCoverArtwork.vue'

/** A player's cover: the whole picture letterboxed on its own blurred art, whatever the frame's shape. */
withDefaults(
  defineProps<{
    src: string
    alt?: string
    /** Named on the placeholder when the cover fails; none draws bare art. */
    title?: string | null
    loading?: 'lazy' | 'eager'
  }>(),
  {
    alt: '',
    title: null,
    loading: 'lazy',
  },
)
</script>

<template>
  <span class="relative isolate block h-full w-full overflow-hidden rounded-[inherit] bg-muted">
    <BookCoverArtwork
      :src="src"
      :has-cover="true"
      :title="title ?? ''"
      :alt="alt"
      :seed="src"
      mode="blurred-fit"
      backdrop-class="blur-xl brightness-75"
      :loading="loading"
      :spine="false"
    />
  </span>
</template>
