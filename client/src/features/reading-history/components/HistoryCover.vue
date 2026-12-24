<script setup lang="ts">
import { computed } from 'vue'
import { isAudioFormat, type ReadingHistoryItem } from '@bookorbit/types'
import BookCoverArtwork from '@/features/book/components/BookCoverArtwork.vue'
import { useCoverVersions } from '@/features/book/composables/useCoverVersions'

const props = defineProps<{
  item: Pick<ReadingHistoryItem, 'id' | 'bookId' | 'title' | 'authors' | 'coverVersion' | 'format' | 'removedAt' | 'seriesName' | 'seriesIndex'>
}>()

const { coverUrl } = useCoverVersions()

const src = computed(() => (props.item.bookId === null ? null : coverUrl(props.item.bookId, 'thumbnail', props.item.coverVersion)))
const seed = computed(() => (props.item.bookId === null ? `read-${props.item.id}` : String(props.item.bookId)))
const isAudio = computed(() => !!props.item.format && isAudioFormat(props.item.format))
</script>

<template>
  <!-- Decorative: every place a cover appears names the book beside it. -->
  <span
    class="relative block shrink-0 overflow-hidden border border-border bg-muted"
    :class="item.removedAt ? 'opacity-55 grayscale' : undefined"
    aria-hidden="true"
  >
    <BookCoverArtwork
      :src="src"
      :has-cover="src !== null"
      :title="item.title"
      :authors="item.authors"
      :series-name="item.seriesName"
      :series-index="item.seriesIndex"
      :is-audio="isAudio"
      :seed="seed"
      mode="fill-crop"
      :spine="false"
    />
  </span>
</template>
