<script setup lang="ts">
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { EPUB_FONT_SIZE_MAX, EPUB_FONT_SIZE_MIN } from '@bookorbit/types'
import { BookOpen, Columns2, RectangleVertical, ScrollText } from '@lucide/vue'
import ReaderRangeField from '@/features/reader/shared/components/ReaderRangeField.vue'
import ReaderSegmentedControl from '@/features/reader/shared/components/ReaderSegmentedControl.vue'
import type { ReaderState } from '../../epub/composables/useReaderState'
import type { ReaderDisplayController } from '../composables/useReaderDisplayBridge'
import ComfortAidsSettings from './ComfortAidsSettings.vue'
import ReadAlongSettings from './ReadAlongSettings.vue'
import ReaderThemeGrid from './ReaderThemeGrid.vue'
import { useComfortI18n } from '../i18n'

/** The display settings reachable from the read-along mini player, without leaving the narration. */
const props = defineProps<{ controller: ReaderDisplayController }>()

const { t } = useI18n()
const { ct } = useComfortI18n()

const state = computed(() => props.controller.state.value)
const comfort = computed(() => props.controller.comfort.value)

const layoutForcedId = useId()
const layoutForced = computed(() => props.controller.flowForced.value)

const labelClass = 'mb-2 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground'

const pagesOptions = computed(() => [
  { value: '1', label: ct('readAlong.onePage'), icon: RectangleVertical },
  { value: '2', label: ct('readAlong.twoPages'), icon: Columns2 },
])
const flowOptions = computed(() => [
  { value: 'paginated', label: t('reader.settings.flow.paginated'), icon: BookOpen },
  { value: 'scrolled', label: t('reader.settings.flow.scrolled'), icon: ScrollText },
])

function look(patch: Partial<ReaderState>) {
  props.controller.updateLook(patch)
}

function setFontSize(size: number) {
  look({ fontSize: Math.round(size) })
}

function setPages(value: string) {
  look({ maxColumnCount: Number(value) })
}

function setFlow(value: string) {
  look({ flow: value as ReaderState['flow'] })
}
</script>

<template>
  <div class="max-h-[min(60vh,34rem)] space-y-4 overflow-y-auto px-3 pb-3 pt-3" data-testid="read-along-display-panel">
    <template v-if="!controller.isFixedLayout.value">
      <ReaderRangeField
        :model-value="state.fontSize"
        :min="EPUB_FONT_SIZE_MIN"
        :max="EPUB_FONT_SIZE_MAX"
        :step="1"
        :label="ct('textSizeSlider')"
        :display-value="t('reader.settings.pixels', { value: state.fontSize })"
        @update:model-value="setFontSize"
      />

      <div>
        <p :class="labelClass">{{ ct('readAlong.pageLayout') }}</p>
        <div class="space-y-2">
          <ReaderSegmentedControl
            :options="pagesOptions"
            :model-value="state.maxColumnCount >= 2 ? '2' : '1'"
            :aria-label="ct('readAlong.pageLayout')"
            :aria-describedby="layoutForced ? layoutForcedId : undefined"
            @update:model-value="setPages"
          />
          <ReaderSegmentedControl
            :options="flowOptions"
            :model-value="state.flow"
            :aria-label="t('reader.settings.readingFlow')"
            :aria-describedby="layoutForced ? layoutForcedId : undefined"
            @update:model-value="setFlow"
          />
          <p v-if="layoutForced" :id="layoutForcedId" data-layout-forced class="text-xs text-muted-foreground">
            {{ ct('readAlong.layoutForced', { switch: ct('readAlong.scrolledView') }) }}
          </p>
        </div>
      </div>
    </template>

    <div>
      <p :class="labelClass">{{ t('reader.settings.pageColor') }}</p>
      <ReaderThemeGrid :theme-name="state.themeName" :is-dark="state.isDark" :custom-themes="comfort.customThemes" @select="look" />
    </div>

    <div>
      <p :class="labelClass">{{ ct('readAlong.title') }}</p>
      <ReadAlongSettings :comfort="comfort" @update="controller.updateComfort" />
    </div>

    <ComfortAidsSettings
      v-if="!controller.isFixedLayout.value"
      :comfort="comfort"
      :look="state"
      @update-comfort="controller.updateComfort"
      @update-look="look"
      @preset="controller.applyPreset"
    />
  </div>
</template>
