<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useCoverVersions } from '../composables/useCoverVersions'
import BookCoverPlaceholder from './BookCoverPlaceholder.vue'

const props = defineProps<{
  bookId: number
  type?: 'thumbnail' | 'cover'
  version?: string | number | Date | null
  class?: string
  alt?: string
}>()

const { coverUrl } = useCoverVersions()
const src = computed(() => coverUrl(props.bookId, props.type ?? 'thumbnail', props.version))

/** A book with no cover, or one whose file is gone, gets the generated cover instead of a broken image. */
const failed = ref(false)
watch(src, () => {
  failed.value = false
})

function handleError() {
  failed.value = true
}
</script>

<template>
  <div v-if="failed" :class="['relative aspect-[2/3] overflow-hidden', props.class]" role="img" :aria-label="props.alt ?? ''">
    <BookCoverPlaceholder :title="props.alt || null" :seed="String(props.bookId)" />
  </div>
  <img v-else :src="src" :class="props.class" :alt="props.alt ?? ''" loading="lazy" @error="handleError" />
</template>
