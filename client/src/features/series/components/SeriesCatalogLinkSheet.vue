<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { SeriesCatalogReviewItem } from '@bookorbit/types'

import FormSheet from '@/components/FormSheet.vue'

const NOT_ON_HARDCOVER = 'none'

const props = defineProps<{
  open: boolean
  item: SeriesCatalogReviewItem | null
  busy: boolean
  error: string | null
}>()

const emit = defineEmits<{
  'update:open': [open: boolean]
  save: [providerSeriesId: string | null]
}>()

const { t } = useI18n()
const choice = ref<string | null>(null)

const title = computed(() => t('seriesCatalog.sheetTitle', { name: props.item?.seriesName ?? '' }))

function reset() {
  choice.value = null
}

function handleOpenChange(open: boolean) {
  emit('update:open', open)
}

function handleChoose(event: Event) {
  choice.value = (event.target as HTMLInputElement).value
}

function handleSubmit() {
  if (choice.value === null) return
  emit('save', choice.value === NOT_ON_HARDCOVER ? null : choice.value)
}
</script>

<template>
  <FormSheet
    :open="props.open"
    :title="title"
    :description="t('seriesCatalog.sheetDescription')"
    :busy="props.busy"
    :dirty="choice !== null"
    :error="props.error"
    :submit-label="t('seriesCatalog.save')"
    :submit-disabled="choice === null"
    submit-test-id="series-catalog-link-save"
    content-class="sm:max-w-md"
    data-testid="series-catalog-link-sheet"
    @update:open="handleOpenChange"
    @opened="reset"
    @submit="handleSubmit"
  >
    <fieldset class="flex-1 space-y-1 overflow-y-auto px-4 py-4">
      <legend class="sr-only">{{ title }}</legend>
      <label
        v-for="candidate in props.item?.candidates ?? []"
        :key="candidate.id"
        class="flex cursor-pointer items-start gap-3 rounded-lg px-2 py-2.5 hover:bg-muted"
        data-testid="series-catalog-candidate"
      >
        <input
          type="radio"
          name="series-catalog-choice"
          class="mt-1 size-4 shrink-0 accent-primary"
          :value="candidate.id"
          :checked="choice === candidate.id"
          @change="handleChoose"
        />
        <span class="min-w-0">
          <span class="block truncate text-sm font-medium text-foreground">{{ candidate.name }}</span>
          <span class="block text-xs text-muted-foreground">{{ t('seriesCatalog.books', { count: candidate.booksCount ?? 0 }) }}</span>
        </span>
      </label>
      <label class="flex cursor-pointer items-start gap-3 rounded-lg px-2 py-2.5 hover:bg-muted" data-testid="series-catalog-not-on-hardcover">
        <input
          type="radio"
          name="series-catalog-choice"
          class="mt-1 size-4 shrink-0 accent-primary"
          :value="NOT_ON_HARDCOVER"
          :checked="choice === NOT_ON_HARDCOVER"
          @change="handleChoose"
        />
        <span class="min-w-0">
          <span class="block text-sm font-medium text-foreground">{{ t('seriesCatalog.notOnHardcover') }}</span>
          <span class="block text-xs text-muted-foreground">{{ t('seriesCatalog.notOnHardcoverHint') }}</span>
        </span>
      </label>
    </fieldset>
  </FormSheet>
</template>
