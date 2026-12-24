<script setup lang="ts">
import { computed, useId, watch } from 'vue'
import {
  COMFORT_FONTS,
  MAX_LINE_CHARS_MAX,
  MAX_LINE_CHARS_MIN,
  findComfortFont,
  type EpubComfortSettings,
  type EpubReaderSettings,
} from '@bookorbit/types'
import { Brain, Glasses } from '@lucide/vue'
import ReaderRangeField from '@/features/reader/shared/components/ReaderRangeField.vue'
import ReaderSegmentedControl from '@/features/reader/shared/components/ReaderSegmentedControl.vue'
import { declareComfortFontInDocument } from '@/lib/comfort-fonts'
import ComfortToggleRow from './ComfortToggleRow.vue'
import { activeSpacingPreset, SPACING_PRESETS, type ComfortPresetId, type SpacingPresetId } from '../lib/presets'
import { useComfortI18n } from '../i18n'

type LookFields = Pick<EpubReaderSettings, 'fontFamily' | 'letterSpacing' | 'wordSpacing'>

const props = defineProps<{ comfort: EpubComfortSettings; look: LookFields; showFonts?: boolean }>()
const emit = defineEmits<{
  updateComfort: [patch: Partial<EpubComfortSettings>]
  updateLook: [patch: Partial<EpubReaderSettings>]
  preset: [id: ComfortPresetId]
}>()

const { ct } = useComfortI18n()
const presetIdBase = `comfort-preset-${useId()}`

const labelClass = 'mb-2 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground'
const DEFAULT_LINE_CHARS = 65

watch(
  () => props.look.fontFamily,
  (family) => declareComfortFontInDocument(family),
  { immediate: true },
)

const selectedFont = computed(() => findComfortFont(props.look.fontFamily)?.id ?? null)
const spacing = computed(() => activeSpacingPreset(props.look) ?? '')
const spacingOptions = computed(() => [
  { value: 'off', label: ct('aids.spacingOff') },
  { value: 'wide', label: ct('aids.spacingWide') },
  { value: 'wider', label: ct('aids.spacingWider') },
])

function setSpacing(id: string) {
  emit('updateLook', { ...SPACING_PRESETS[id as SpacingPresetId] })
}

function setLineLimit(on: boolean) {
  emit('updateComfort', { maxLineChars: on ? DEFAULT_LINE_CHARS : null })
}

function setMaxLineChars(maxLineChars: number) {
  emit('updateComfort', { maxLineChars })
}

function setBionicReading(bionicReading: boolean) {
  emit('updateComfort', { bionicReading })
}

function setReadingRuler(readingRuler: boolean) {
  emit('updateComfort', { readingRuler })
}

function setLineFocus(lineFocus: boolean) {
  emit('updateComfort', { lineFocus })
}

function setPlainAlignment(plainAlignment: boolean) {
  emit('updateComfort', { plainAlignment })
}

const presets = computed(() => [
  {
    id: 'dyslexia' as const,
    icon: Glasses,
    label: ct('presets.dyslexia'),
    hint: ct('presets.dyslexiaHint'),
    labelId: `${presetIdBase}-dyslexia-label`,
    hintId: `${presetIdBase}-dyslexia-hint`,
  },
  {
    id: 'adhd' as const,
    icon: Brain,
    label: ct('presets.adhd'),
    hint: ct('presets.adhdHint'),
    labelId: `${presetIdBase}-adhd-label`,
    hintId: `${presetIdBase}-adhd-hint`,
  },
])
</script>

<template>
  <div class="space-y-4">
    <div>
      <p :class="labelClass">{{ ct('presets.title') }}</p>
      <div class="grid gap-2 sm:grid-cols-2">
        <button
          v-for="preset in presets"
          :key="preset.id"
          type="button"
          class="flex items-start gap-2.5 rounded-lg border border-border p-2.5 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55"
          :data-preset="preset.id"
          :aria-labelledby="preset.labelId"
          :aria-describedby="preset.hintId"
          @click="emit('preset', preset.id)"
        >
          <component :is="preset.icon" :size="18" class="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
          <span class="min-w-0">
            <span :id="preset.labelId" class="block text-[13px] font-semibold text-foreground">{{ preset.label }}</span>
            <span :id="preset.hintId" class="mt-0.5 block text-xs leading-snug text-muted-foreground">{{ preset.hint }}</span>
          </span>
        </button>
      </div>
      <p class="mt-2 text-xs text-muted-foreground">{{ ct('presets.hint') }}</p>
    </div>

    <div v-if="showFonts !== false">
      <p :class="labelClass">{{ ct('fonts.title') }}</p>
      <div class="grid grid-cols-2 gap-2">
        <button
          v-for="font in COMFORT_FONTS"
          :key="font.id"
          type="button"
          class="h-10 truncate rounded-lg border px-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55"
          :class="selectedFont === font.id ? 'border-primary bg-primary text-primary-foreground' : 'border-border text-foreground hover:bg-muted'"
          :style="selectedFont === font.id ? { fontFamily: font.stack } : {}"
          :aria-pressed="selectedFont === font.id"
          @click="emit('updateLook', { fontFamily: font.stack, fontWeight: 400, fontStyle: 'normal' })"
        >
          {{ font.label }}
        </button>
      </div>
    </div>

    <div class="space-y-3">
      <p :class="labelClass">{{ ct('aids.title') }}</p>
      <ComfortToggleRow
        :model-value="comfort.bionicReading"
        :label="ct('aids.bionic')"
        :hint="ct('aids.bionicHint')"
        @update:model-value="setBionicReading"
      />
      <ComfortToggleRow
        :model-value="comfort.readingRuler"
        :label="ct('aids.ruler')"
        :hint="ct('aids.rulerHint')"
        @update:model-value="setReadingRuler"
      />
      <ComfortToggleRow
        :model-value="comfort.lineFocus"
        :label="ct('aids.lineFocus')"
        :hint="ct('aids.lineFocusHint')"
        @update:model-value="setLineFocus"
      />
      <ComfortToggleRow
        :model-value="comfort.plainAlignment"
        :label="ct('aids.plainAlignment')"
        :hint="ct('aids.plainAlignmentHint')"
        @update:model-value="setPlainAlignment"
      />
    </div>

    <div>
      <p :class="labelClass">{{ ct('aids.spacing') }}</p>
      <ReaderSegmentedControl :options="spacingOptions" :model-value="spacing" :aria-label="ct('aids.spacing')" @update:model-value="setSpacing" />
    </div>

    <div class="space-y-3">
      <ComfortToggleRow :model-value="comfort.maxLineChars !== null" :label="ct('aids.lineLengthLimit')" @update:model-value="setLineLimit" />
      <ReaderRangeField
        v-if="comfort.maxLineChars !== null"
        :model-value="comfort.maxLineChars"
        :min="MAX_LINE_CHARS_MIN"
        :max="MAX_LINE_CHARS_MAX"
        :step="5"
        :label="ct('aids.lineLength')"
        :display-value="ct('aids.lineLengthValue', { count: comfort.maxLineChars })"
        @update:model-value="setMaxLineChars"
      />
    </div>
  </div>
</template>
