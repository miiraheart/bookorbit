<script setup lang="ts">
import { computed } from 'vue'
import { LYRICS_WORD_CLASS, type LyricsLine } from '../lib/lyrics'
import { useComfortI18n } from '../i18n'

const props = defineProps<{
  line: LyricsLine
  current: boolean
  /** The id of the word being spoken, when it is in this line. */
  spokenId: string | null
  color: string
}>()

const { ct } = useComfortI18n()

const tokenClasses = computed(() =>
  props.line.tokens.map((token) => [
    token.italic ? 'italic' : '',
    token.bold ? 'font-bold' : '',
    props.line.wordLevel && props.spokenId !== null && token.id === props.spokenId ? LYRICS_WORD_CLASS : '',
  ]),
)
</script>

<template>
  <button
    type="button"
    class="lyrics-line"
    :style="{ color }"
    :data-line-fragment="line.fragment"
    :data-testid="current ? 'lyrics-current' : undefined"
    :aria-current="current ? 'true' : undefined"
    :aria-label="ct('readAlong.jumpTo', { text: line.text })"
  >
    <span v-for="(token, index) in line.tokens" :key="index" :class="tokenClasses[index]" :data-fragment="token.fragment ?? undefined">{{
      token.text
    }}</span>
  </button>
</template>

<style scoped>
.lyrics-line {
  display: block;
  width: 100%;
  border-radius: 0.5rem;
  padding: 0.1em 0.3em;
  text-align: start;
  font: inherit;
  color: inherit;
  background: transparent;
  overflow-wrap: anywhere;
  transition: color 0.25s ease;
}
.lyrics-line:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 2px;
}
@media (prefers-reduced-motion: reduce) {
  .lyrics-line {
    transition: none;
  }
}
</style>
