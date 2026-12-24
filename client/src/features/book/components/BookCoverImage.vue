<script setup lang="ts">
import { computed } from 'vue'
import { useCoverVersions } from '../composables/useCoverVersions'
import BookCoverArtwork from './BookCoverArtwork.vue'

/** A book's cover by its id, in a frame the caller sizes through `class`. */
const props = defineProps<{
  bookId: number
  type?: 'thumbnail' | 'cover'
  version?: string | number | Date | null
  class?: string
  alt?: string
  title?: string | null
}>()

const emit = defineEmits<{ error: [] }>()

const { coverUrl } = useCoverVersions()
const src = computed(() => coverUrl(props.bookId, props.type ?? 'thumbnail', props.version))

function handleError() {
  emit('error')
}
</script>

<template>
  <span class="relative block overflow-hidden" :class="props.class">
    <BookCoverArtwork
      :src="src"
      :has-cover="true"
      :title="title ?? null"
      :alt="alt ?? ''"
      :seed="String(bookId)"
      mode="fill-crop"
      :spine="false"
      @error="handleError"
    />
  </span>
</template>
