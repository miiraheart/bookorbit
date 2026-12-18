<script setup lang="ts">
import { computed } from 'vue'
import {
  READ_ALONG_LYRICS_SCALE_MAX,
  READ_ALONG_LYRICS_SCALE_MIN,
  READ_ALONG_OPACITY_MAX,
  READ_ALONG_OPACITY_MIN,
  READ_ALONG_RATE_MAX,
  READ_ALONG_RATE_MIN,
  type EpubComfortSettings,
  type ReadAlongHighlightUnit,
} from '@bookorbit/types'
import { formatNumber } from '@/i18n/formatters'
import ReaderRangeField from '@/features/reader/shared/components/ReaderRangeField.vue'
import ReaderSegmentedControl from '@/features/reader/shared/components/ReaderSegmentedControl.vue'
import ComfortToggleRow from './ComfortToggleRow.vue'
import HighlightColorPicker from './HighlightColorPicker.vue'
import { useComfortI18n } from '../i18n'
import { useReaderDisplayBridge } from '../composables/useReaderDisplayBridge'

withDefaults(
  defineProps<{
    comfort: EpubComfortSettings
    /** The mini player has its own speed control, so it hides this one. */
    showSpeed?: boolean
  }>(),
  { showSpeed: true },
)
const emit = defineEmits<{ update: [patch: Partial<EpubComfortSettings>] }>()

const { t, ct } = useComfortI18n()
const { controller } = useReaderDisplayBridge()
/** Lyrics, follow and scrolled view move reflowable text; a fixed layout page has none. */
const reflowable = computed(() => !controller.value?.isFixedLayout.value)

const SLEEP_CHOICES = [0, 5, 10, 15, 30, 60] as const
const labelClass = 'mb-2 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground'
const chipClass =
  'rounded-full border px-3 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55'

const styleOptions = computed(() => [
  { value: 'filled', label: ct('readAlong.styleFilled') },
  { value: 'underline', label: ct('readAlong.styleUnderline') },
  { value: 'outline', label: ct('readAlong.styleOutline') },
  { value: 'bold', label: ct('readAlong.styleBold') },
])
const unitOptions = computed(() => [
  { value: 'sentence-word', label: ct('readAlong.unitSentenceWord') },
  { value: 'sentence', label: ct('readAlong.unitSentence') },
  { value: 'word', label: ct('readAlong.unitWord') },
])
const followOptions = computed(() => [
  { value: 'middle', label: ct('readAlong.followMiddle') },
  { value: 'upper', label: ct('readAlong.followUpper') },
])

const decimal = (value: number) => formatNumber(value, { minimumFractionDigits: 0, maximumFractionDigits: 2 })
const update = (patch: Partial<EpubComfortSettings>) => emit('update', patch)

function setHighlightUnit(value: string) {
  update({ readAlongHighlightUnit: value as ReadAlongHighlightUnit })
}

function setRate(readAlongRate: number) {
  update({ readAlongRate })
}

function setHighlightColor(readAlongHighlightColor: string | null) {
  update({ readAlongHighlightColor })
}

function setHighlightStyle(value: string) {
  update({ readAlongHighlightStyle: value as EpubComfortSettings['readAlongHighlightStyle'] })
}

function setHighlightOpacity(readAlongHighlightOpacity: number) {
  update({ readAlongHighlightOpacity })
}

function setFollow(value: string) {
  update({ readAlongFollow: value as EpubComfortSettings['readAlongFollow'] })
}

function setScrolledView(readAlongScrolledView: boolean) {
  update({ readAlongScrolledView })
}

function setLyrics(readAlongLyrics: boolean) {
  update({ readAlongLyrics })
}

function setLyricsScale(scale: number) {
  update({ readAlongLyricsScale: Math.round(scale * 10) / 10 })
}
</script>

<template>
  <div class="space-y-4">
    <ReaderRangeField
      v-if="showSpeed"
      :model-value="comfort.readAlongRate"
      :min="READ_ALONG_RATE_MIN"
      :max="READ_ALONG_RATE_MAX"
      :step="0.25"
      :label="ct('readAlong.speed')"
      :display-value="ct('readAlong.speedValue', { value: decimal(comfort.readAlongRate) })"
      @update:model-value="setRate"
    />

    <div>
      <p :class="labelClass">{{ ct('readAlong.sleep') }}</p>
      <div class="flex flex-wrap gap-2" role="group" :aria-label="ct('readAlong.sleep')">
        <button
          v-for="minutes in SLEEP_CHOICES"
          :key="minutes"
          type="button"
          :class="[
            chipClass,
            comfort.readAlongSleepMinutes === minutes
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-border text-foreground hover:bg-muted',
          ]"
          :aria-pressed="comfort.readAlongSleepMinutes === minutes"
          @click="update({ readAlongSleepMinutes: minutes })"
        >
          {{ minutes === 0 ? ct('readAlong.sleepOff') : ct('readAlong.sleepValue', { count: minutes }) }}
        </button>
      </div>
    </div>

    <HighlightColorPicker :model-value="comfort.readAlongHighlightColor" @update:model-value="setHighlightColor" />

    <div>
      <p :class="labelClass">{{ ct('readAlong.highlightUnit') }}</p>
      <ReaderSegmentedControl
        :options="unitOptions"
        :model-value="comfort.readAlongHighlightUnit"
        :aria-label="ct('readAlong.highlightUnit')"
        data-testid="read-along-highlight-unit"
        @update:model-value="setHighlightUnit"
      />
    </div>

    <div>
      <p :class="labelClass">{{ ct('readAlong.highlightStyle') }}</p>
      <ReaderSegmentedControl
        :options="styleOptions"
        :model-value="comfort.readAlongHighlightStyle"
        :aria-label="ct('readAlong.highlightStyle')"
        @update:model-value="setHighlightStyle"
      />
    </div>

    <ReaderRangeField
      v-if="comfort.readAlongHighlightStyle === 'filled'"
      :model-value="comfort.readAlongHighlightOpacity"
      :min="READ_ALONG_OPACITY_MIN"
      :max="READ_ALONG_OPACITY_MAX"
      :step="0.05"
      :label="ct('readAlong.opacity')"
      :display-value="t('reader.settings.percent', { value: Math.round(comfort.readAlongHighlightOpacity * 100) })"
      @update:model-value="setHighlightOpacity"
    />

    <div v-if="reflowable">
      <p :class="labelClass">{{ ct('readAlong.follow') }}</p>
      <ReaderSegmentedControl
        :options="followOptions"
        :model-value="comfort.readAlongFollow"
        :aria-label="ct('readAlong.follow')"
        @update:model-value="setFollow"
      />
    </div>

    <ComfortToggleRow
      v-if="reflowable"
      :model-value="comfort.readAlongScrolledView"
      :label="ct('readAlong.scrolledView')"
      :hint="ct('readAlong.scrolledViewHint')"
      @update:model-value="setScrolledView"
    />

    <ComfortToggleRow
      v-if="reflowable"
      :model-value="comfort.readAlongLyrics"
      :label="ct('readAlong.lyrics')"
      :hint="ct('readAlong.lyricsHint')"
      @update:model-value="setLyrics"
    />

    <ReaderRangeField
      v-if="reflowable && comfort.readAlongLyrics"
      :model-value="comfort.readAlongLyricsScale"
      :min="READ_ALONG_LYRICS_SCALE_MIN"
      :max="READ_ALONG_LYRICS_SCALE_MAX"
      :step="0.1"
      :label="ct('readAlong.lyricsSize')"
      :display-value="ct('readAlong.lyricsSizeValue', { value: decimal(comfort.readAlongLyricsScale) })"
      @update:model-value="setLyricsScale"
    />
  </div>
</template>
