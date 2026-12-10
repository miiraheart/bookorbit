<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { isGraphicAudioPublisher, type ReleaseCandidateItem } from '@bookorbit/types'
import { useReleaseWishText } from '../i18n'

/**
 * The production and publisher of one release row, in the row's own chip style. GraphicAudio is
 * named as such; another full-cast production keeps the picker's "Dramatized" chip, which the list
 * already drops when every release shares it.
 */
const props = defineProps<{
  release: Pick<ReleaseCandidateItem, 'dramatized' | 'publisher'>
  chipClass: string
  infoClass: string
  mutedClass: string
  /** Every release in the list is dramatized, and the list already says so once. */
  allDramatized: boolean
}>()

const { t } = useI18n()
const wt = useReleaseWishText()

const graphicAudio = computed(() => isGraphicAudioPublisher(props.release.publisher))
const otherPublisher = computed(() => (graphicAudio.value ? null : props.release.publisher))
</script>

<template>
  <span v-if="graphicAudio" data-graphic-audio :class="[chipClass, infoClass]" :title="wt('chips.publisher', { name: release.publisher })">
    {{ wt('chips.graphicAudio') }}
  </span>
  <span v-else-if="release.dramatized && !allDramatized" data-dramatized :class="[chipClass, infoClass]">
    {{ t('bookRequests.releases.dramatized') }}
  </span>
  <span
    v-if="otherPublisher"
    data-publisher
    :class="[chipClass, mutedClass, 'max-w-40 min-w-0']"
    :title="wt('chips.publisher', { name: otherPublisher })"
  >
    <span class="truncate">{{ otherPublisher }}</span>
  </span>
</template>
