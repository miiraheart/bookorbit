<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { canonicalSeriesIndex, createsReadingOrderCycle, type SeriesReadingOrderMove } from '@bookorbit/types'

import FormSheet from '@/components/FormSheet.vue'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import type { ReadingOrderChoice } from '../composables/useSeriesReadingOrder'

const props = defineProps<{
  open: boolean
  bookTitle: string
  position: string
  current: { choice: ReadingOrderChoice; after: string | null }
  /** The reader's moves in this series, so a move that would make a loop is caught before saving. */
  moves: SeriesReadingOrderMove[]
  busy: boolean
  error: string | null
}>()

const emit = defineEmits<{
  'update:open': [open: boolean]
  save: [choice: ReadingOrderChoice, after: string]
}>()

const { t } = useI18n()

const choice = ref<ReadingOrderChoice>('series')
const after = ref('')

const afterPosition = computed(() => canonicalSeriesIndex(after.value))
const makesLoop = computed(() => afterPosition.value !== null && createsReadingOrderCycle(props.moves, props.position, afterPosition.value))
const afterValid = computed(() => afterPosition.value !== null && !makesLoop.value)
const dirty = computed(
  () => choice.value !== props.current.choice || (choice.value === 'after' && after.value.trim() !== (props.current.after ?? '')),
)
const submitDisabled = computed(() => !dirty.value || (choice.value === 'after' && !afterValid.value))

function reset() {
  choice.value = props.current.choice
  after.value = props.current.after ?? ''
}

function handleChoice(value: string | number) {
  choice.value = value as ReadingOrderChoice
}

function handleOpenChange(open: boolean) {
  emit('update:open', open)
}

function handleSubmit() {
  emit('save', choice.value, after.value)
}
</script>

<template>
  <FormSheet
    :open="props.open"
    :title="t('series.readingOrder.sheetTitle')"
    :description="t('series.readingOrder.sheetDescription', { title: props.bookTitle, position: props.position })"
    :busy="props.busy"
    :dirty="dirty"
    :error="props.error"
    :submit-disabled="submitDisabled"
    submit-test-id="series-reading-order-save"
    content-class="sm:max-w-md"
    data-testid="series-reading-order-sheet"
    @update:open="handleOpenChange"
    @opened="reset"
    @submit="handleSubmit"
  >
    <div class="flex-1 space-y-5 overflow-y-auto px-4 py-4">
      <label class="flex flex-col gap-1.5 text-sm font-medium text-foreground">
        {{ t('series.readingOrder.placeLabel') }}
        <Select :model-value="choice" data-testid="series-reading-order-choice" @update:model-value="handleChoice">
          <option value="series">{{ t('series.readingOrder.choiceSeries') }}</option>
          <option value="first">{{ t('series.readingOrder.choiceFirst') }}</option>
          <option value="after">{{ t('series.readingOrder.choiceAfter') }}</option>
        </Select>
      </label>
      <label v-if="choice === 'after'" class="flex flex-col gap-1.5 text-sm font-medium text-foreground">
        {{ t('series.readingOrder.afterLabel') }}
        <Input v-model="after" inputmode="decimal" data-testid="series-reading-order-after" :aria-invalid="after.trim() !== '' && !afterValid" />
        <span v-if="makesLoop" class="text-xs font-normal text-destructive" data-testid="series-reading-order-loop">
          {{ t('series.readingOrder.loop', { position: after.trim() }) }}
        </span>
        <span v-else class="text-xs font-normal text-muted-foreground">{{ t('series.readingOrder.afterHint') }}</span>
      </label>
      <p class="text-xs text-muted-foreground">{{ t('series.readingOrder.onlyYou') }}</p>
    </div>
  </FormSheet>
</template>
