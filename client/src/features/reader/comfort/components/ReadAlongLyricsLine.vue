<script setup lang="ts">
import { computed } from 'vue'
import { JOINED_SCRIPT_TEXT } from '../../epub/lib/text-blocks'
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

const tokenStyles = computed(() => props.line.tokens.map((token) => (JOINED_SCRIPT_TEXT.test(token.text) ? { letterSpacing: 'normal' } : undefined)))

const tokenClasses = computed(() =>
  props.line.tokens.map((token) => [
    token.italic ? 'italic' : '',
    token.bold ? 'font-bold' : '',
    props.line.wordLevel && props.spokenId !== null && token.id === props.spokenId ? LYRICS_WORD_CLASS : '',
  ]),
)
</script>

<template>
  <p class="lyrics-line" :style="{ color }">
    <span
      role="button"
      tabindex="0"
      class="lyrics-text"
      :data-line-fragment="line.fragment"
      :data-testid="current ? 'lyrics-current' : undefined"
      :aria-current="current ? 'true' : undefined"
      :aria-label="ct('readAlong.jumpTo', { text: line.text })"
      ><span
        v-for="(token, index) in line.tokens"
        :key="index"
        :class="tokenClasses[index]"
        :style="tokenStyles[index]"
        :data-fragment="token.fragment ?? undefined"
        >{{ token.text }}</span
      ></span
    >
  </p>
</template>

<style scoped>
.lyrics-line {
  overflow-wrap: anywhere;
  transition: color 0.25s ease;
}
.lyrics-text {
  cursor: pointer;
  border-radius: 0.25em;
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
}
.lyrics-text:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 2px;
}
@media (prefers-reduced-motion: reduce) {
  .lyrics-line {
    transition: none;
  }
}
</style>
