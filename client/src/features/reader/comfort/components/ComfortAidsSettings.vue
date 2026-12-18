<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  COMFORT_FONTS,
  MAX_LINE_CHARS_MAX,
  MAX_LINE_CHARS_MIN,
  findComfortFont,
  type ComfortPresetId,
  type EpubComfortSettings,
  type EpubReaderSettings,
} from '@bookorbit/types'
import { Brain, Check, Glasses } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/features/auth/composables/useAuth'
import ReaderRangeField from '@/features/reader/shared/components/ReaderRangeField.vue'
import ReaderSegmentedControl from '@/features/reader/shared/components/ReaderSegmentedControl.vue'
import { declareComfortFontInDocument } from '@/lib/comfort-fonts'
import ComfortToggleRow from './ComfortToggleRow.vue'
import { activeSpacingPreset, SPACING_PRESETS, type SpacingPresetId } from '../lib/presets'
import { useComfortI18n } from '../i18n'

type LookFields = Pick<EpubReaderSettings, 'fontFamily' | 'letterSpacing' | 'wordSpacing'>

const props = defineProps<{
  comfort: EpubComfortSettings
  look: LookFields
  showFonts?: boolean
  /** Presets turned on in the account defaults. */
  activePresets?: ComfortPresetId[]
  /** Settings a preset sets that the open book keeps for itself, so the preset does not show there. */
  presetPinnedKeys?: string[]
  /** Turns both presets and every aid off; resolves to the undo. */
  turnOffAids?: () => Promise<() => void>
  /** In the reader: the page width keeps lines shorter than the limit asks. */
  lineLimitedByPage?: boolean
  /** In the reader: the open book still holds the look an old version of this preset saved on it. */
  oldPresetImprint?: ComfortPresetId | null
}>()
const emit = defineEmits<{
  updateComfort: [patch: Partial<EpubComfortSettings>]
  updateLook: [patch: Partial<EpubReaderSettings>]
  preset: [id: ComfortPresetId]
  dropOldPreset: []
}>()

const { ct } = useComfortI18n()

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

const { locale } = useI18n()
const { user } = useAuth()
const idPrefix = useId()
const pinnedNoteId = `${idPrefix}-preset-pinned`

const presetHint = computed(() => (user.value?.settings?.syncReaderPreferences === true ? ct('presets.hint') : ct('presets.hintDevice')))

const pinnedNote = computed(() => {
  const keys = props.presetPinnedKeys ?? []
  if (keys.length === 0) return null
  const names = keys.map((key) => ct(`presets.keys.${key}`))
  return ct('presets.pinned', { keys: new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(names) })
})

const oldPresetNote = computed(() => (props.oldPresetImprint ? ct('presets.oldImprint', { name: ct(`presets.${props.oldPresetImprint}`) }) : null))

function handleDropOldPreset() {
  emit('dropOldPreset')
}

const anyAidOn = computed(
  () =>
    (props.activePresets?.length ?? 0) > 0 ||
    props.comfort.lineFocus ||
    props.comfort.bionicReading ||
    props.comfort.readingRuler ||
    props.comfort.plainAlignment ||
    props.comfort.maxLineChars !== null ||
    props.look.letterSpacing !== null ||
    props.look.wordSpacing !== null,
)

/** Held only while this panel is open: closing it ends the chance to undo. */
const undoAidsOff = ref<(() => void) | null>(null)
const aidsTurnedOff = ref(false)

async function handleTurnOffAids() {
  if (!props.turnOffAids) return
  undoAidsOff.value = await props.turnOffAids()
  aidsTurnedOff.value = true
}

function handleUndoAidsOff() {
  undoAidsOff.value?.()
  undoAidsOff.value = null
  aidsTurnedOff.value = false
}

const presets = computed(() =>
  [
    { id: 'dyslexia' as const, icon: Glasses, label: ct('presets.dyslexia'), hint: ct('presets.dyslexiaHint') },
    { id: 'adhd' as const, icon: Brain, label: ct('presets.adhd'), hint: ct('presets.adhdHint') },
  ].map((preset) => {
    const hintId = `${idPrefix}-preset-${preset.id}`
    return {
      ...preset,
      hintId,
      pressed: props.activePresets?.includes(preset.id) ?? false,
      describedBy: pinnedNote.value ? `${hintId} ${pinnedNoteId}` : hintId,
    }
  }),
)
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
          class="flex items-start gap-2.5 rounded-lg border p-2.5 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55"
          :class="preset.pressed ? 'border-primary bg-accent' : 'border-border'"
          :data-preset="preset.id"
          :aria-label="preset.label"
          :aria-pressed="preset.pressed"
          :aria-describedby="preset.describedBy"
          @click="emit('preset', preset.id)"
        >
          <component :is="preset.icon" :size="18" class="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
          <span class="min-w-0 flex-1">
            <span class="block text-[13px] font-semibold text-foreground">{{ preset.label }}</span>
            <span :id="preset.hintId" class="mt-0.5 block text-xs leading-snug text-muted-foreground">{{ preset.hint }}</span>
          </span>
          <Check v-if="preset.pressed" data-pressed-mark :size="16" class="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
        </button>
      </div>
      <p class="mt-2 text-xs text-muted-foreground">{{ presetHint }}</p>
      <p v-if="pinnedNote" :id="pinnedNoteId" data-preset-pinned class="mt-1 text-xs text-muted-foreground">{{ pinnedNote }}</p>
      <div v-if="oldPresetNote" data-old-preset class="mt-2 space-y-2 rounded-lg border border-border p-2.5">
        <p class="text-xs text-muted-foreground">{{ oldPresetNote }}</p>
        <Button type="button" variant="outline" size="sm" @click="handleDropOldPreset">{{ ct('presets.useAccountForBook') }}</Button>
      </div>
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
      <div v-if="turnOffAids && (anyAidOn || aidsTurnedOff)" class="flex flex-wrap items-center gap-2">
        <Button v-if="anyAidOn" type="button" variant="outline" size="sm" data-aids-off @click="handleTurnOffAids">
          {{ ct('aids.turnOffAll') }}
        </Button>
        <p role="status" class="flex items-center gap-2 text-xs text-muted-foreground">
          <template v-if="undoAidsOff">
            {{ ct('aids.turnedOffAll') }}
            <Button type="button" variant="link" size="sm" class="h-auto p-0" @click="handleUndoAidsOff">{{ ct('aids.undo') }}</Button>
          </template>
        </p>
      </div>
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
      <p v-if="comfort.maxLineChars !== null && lineLimitedByPage" data-line-limited class="text-xs text-muted-foreground">
        {{ ct('aids.lineLengthLimited') }}
      </p>
    </div>
  </div>
</template>
