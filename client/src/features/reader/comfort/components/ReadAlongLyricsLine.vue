<script setup lang="ts">
import { computed } from 'vue'
import { scriptRuns } from '../../epub/lib/text-blocks'
import { BIONIC_CLASS, bionicParts } from '../lib/bionic'
import { LYRICS_WORD_CLASS, type LyricsLine } from '../lib/lyrics'
import { useComfortI18n } from '../i18n'

const props = defineProps<{
  line: LyricsLine
  current: boolean
  /** The id of the word being spoken, when it is in this line. */
  spokenId: string | null
  color: string
  /** Bold word starts, as the reader draws them on the page. */
  bionic?: boolean
}>()

const { ct } = useComfortI18n()

/** Each token cut into script runs: text in a joined script never takes the page's letter spacing. */
const tokenRuns = computed(() =>
  props.line.tokens.map((token) =>
    scriptRuns(token.text).map((run) => ({
      ...run,
      parts: props.bionic && !token.wholeWords ? bionicParts(run.text) : [{ text: run.text, bold: false }],
    })),
  ),
)
const JOINED_RUN_STYLE = { letterSpacing: 'normal' }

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
      ><span v-for="(token, index) in line.tokens" :key="index" :class="tokenClasses[index]" :data-fragment="token.fragment ?? undefined"
        ><span v-for="(run, runIndex) in tokenRuns[index]" :key="runIndex" :style="run.joined ? JOINED_RUN_STYLE : undefined"
          ><template v-for="(part, partIndex) in run.parts" :key="partIndex"
            ><b v-if="part.bold" :class="BIONIC_CLASS">{{ part.text }}</b
            ><template v-else>{{ part.text }}</template></template
          ></span
        ></span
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
