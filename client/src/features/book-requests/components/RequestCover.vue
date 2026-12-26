<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { StoredBookRequestMediaKind } from '@bookorbit/types'
import BookCoverArtwork from '@/features/book/components/BookCoverArtwork.vue'

const props = withDefaults(
  defineProps<{
    src: string | null
    fallbackSources?: string[]
    sourceKey?: string
    mediaKind: StoredBookRequestMediaKind
    /** Named on the placeholder when no cover loads. */
    title?: string | null
    /** The frame's shape, for a square inset of audiobook art. */
    frameAspectRatio?: string
    /** Sizing lives with the caller, because a table thumbnail and a page header differ. */
    class?: string
  }>(),
  { title: null, frameAspectRatio: undefined, class: '' },
)

/**
 * Cover URLs come from metadata providers, so they point at hosts BookOrbit does not control and
 * fail routinely. A bare `v-if="coverUrl"` only covers the null case: a URL that is present but
 * dead renders as a transparent gap where the cover should be, which reads as a broken row. Each
 * failure moves to the next source, and the placeholder shows once none is left.
 */
const failedIndex = ref(0)

const emit = defineEmits<{
  sourceChange: [payload: { key: string | undefined; src: string | null }]
}>()

const sources = computed(() =>
  [props.src, ...(props.fallbackSources ?? [])]
    .filter((src): src is string => Boolean(src))
    .filter((src, index, values) => values.indexOf(src) === index),
)
const sourceSignature = computed(() => sources.value.join('\u0000'))

const currentSrc = computed(() => sources.value[failedIndex.value] ?? null)

watch(sourceSignature, () => {
  failedIndex.value = 0
})

watch(
  currentSrc,
  (src) => {
    emit('sourceChange', { key: props.sourceKey, src })
  },
  { immediate: true },
)

const isAudio = computed(() => props.mediaKind === 'audiobook')

function handleError() {
  failedIndex.value += 1
}
</script>

<template>
  <span class="block shrink-0 overflow-hidden rounded-xs border border-border bg-muted" :class="props.class" aria-hidden="true">
    <!-- Positioning stays with the caller (an inset is absolute), so the cover's own frame sits inside. -->
    <span class="relative block size-full">
      <BookCoverArtwork
        :src="currentSrc"
        :has-cover="currentSrc !== null"
        :title="title ?? ''"
        :is-audio="isAudio"
        :seed="sourceKey ?? title ?? mediaKind"
        :frame-aspect-ratio="frameAspectRatio"
        mode="fill-crop"
        :spine="false"
        @error="handleError"
      />
    </span>
  </span>
</template>
