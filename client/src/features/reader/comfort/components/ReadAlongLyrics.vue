<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { fragmentId, lyricsWindow, type LyricsLine } from '../lib/lyrics'
import { useComfortI18n } from '../i18n'

const props = defineProps<{
  currentFragment: string | null
  sectionIndex: number | null
  loadLines: (sectionIndex: number) => Promise<LyricsLine[]>
  fontFamily: string | null
  fontSize: number
  scale: number
  lineHeight: number
  fg: string
  bg: string
  /** @font-face rules for uploaded fonts, which the app document does not otherwise declare. */
  fontFaceCss: string
}>()
const emit = defineEmits<{ jump: [fragment: string] }>()

const { ct } = useComfortI18n()

const lines = ref<LyricsLine[]>([])
let loadedSection: number | null = null
let loadId = 0

async function ensureLines(section: number | null, fragment: string | null) {
  if (section === null) return
  const known = lyricsWindow(lines.value, fragment).current
  if (section === loadedSection && known) return
  const id = ++loadId
  const next = await props.loadLines(section)
  if (id !== loadId) return
  loadedSection = section
  lines.value = next
}

watch(() => [props.sectionIndex, props.currentFragment] as const, ([section, fragment]) => void ensureLines(section, fragment), { immediate: true })

const view = computed(() => lyricsWindow(lines.value, props.currentFragment))

const style = document.createElement('style')
style.setAttribute('data-read-along-lyrics-fonts', '')
document.head.appendChild(style)
watch(
  () => props.fontFaceCss,
  (css) => (style.textContent = css),
  { immediate: true },
)
onUnmounted(() => style.remove())

const currentId = computed(() => fragmentId(props.currentFragment))

const family = computed(() => props.fontFamily ?? 'serif')
const currentSize = computed(() => `min(${Math.round(props.fontSize * props.scale)}px, 12vw)`)
const sideSize = computed(() => `min(${Math.round(props.fontSize * Math.max(1, props.scale * 0.62))}px, 7vw)`)
</script>

<template>
  <div
    class="absolute inset-0 z-[45] flex flex-col items-center overflow-y-auto px-5 pb-28 pt-16 sm:px-10"
    :style="{ background: bg, color: fg, fontFamily: family, lineHeight: String(lineHeight) }"
    data-testid="read-along-lyrics"
    aria-live="polite"
  >
    <div class="my-auto flex w-full max-w-[min(56rem,100%)] flex-col gap-[0.9em] text-center">
      <button
        v-for="line in view.previous"
        :key="line.fragment"
        type="button"
        class="lyrics-line opacity-40 hover:opacity-70 focus-visible:opacity-70"
        :style="{ fontSize: sideSize }"
        :aria-label="ct('readAlong.jumpTo', { text: line.text })"
        @click="emit('jump', line.fragment)"
      >
        {{ line.text }}
      </button>
      <p v-if="view.current" class="font-semibold" :style="{ fontSize: currentSize }" data-testid="lyrics-current">
        <template v-for="(part, index) in view.current.parts" :key="part.fragment">
          <span v-if="index > 0"> </span>
          <span :class="view.current.parts.length > 1 && fragmentId(part.fragment) === currentId ? 'lyrics-now' : undefined">{{ part.text }}</span>
        </template>
      </p>
      <p v-else class="text-base opacity-60">{{ ct('readAlong.lyricsLoading') }}</p>
      <button
        v-for="line in view.next"
        :key="line.fragment"
        type="button"
        class="lyrics-line opacity-40 hover:opacity-70 focus-visible:opacity-70"
        :style="{ fontSize: sideSize }"
        :aria-label="ct('readAlong.jumpTo', { text: line.text })"
        @click="emit('jump', line.fragment)"
      >
        {{ line.text }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.lyrics-line {
  display: block;
  width: 100%;
  border-radius: 0.5rem;
  padding: 0.15em 0.4em;
  text-align: center;
  font: inherit;
  font-size: inherit;
  color: inherit;
  background: transparent;
  transition: opacity 0.2s ease;
  overflow-wrap: anywhere;
}
.lyrics-now {
  text-decoration: underline;
  text-decoration-thickness: 0.08em;
  text-underline-offset: 0.18em;
}
.lyrics-line:focus-visible {
  outline: 2px solid currentColor;
}
@media (prefers-reduced-motion: reduce) {
  .lyrics-line {
    transition: none;
  }
}
</style>
