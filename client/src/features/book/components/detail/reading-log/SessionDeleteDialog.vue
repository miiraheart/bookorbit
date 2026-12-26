<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { SessionDeletionPreview } from '@bookorbit/types'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import { formatDate } from '@/i18n/formatters'

const props = defineProps<{
  open: boolean
  busy: boolean
  /** Null while it is being read, and when it could not be. */
  preview: SessionDeletionPreview | null
  previewFailed: boolean
}>()

const emit = defineEmits<{ close: []; confirm: [restorePrevious: boolean] }>()

const { t } = useI18n()

const choice = ref<'restore' | 'stay'>('restore')

watch(
  () => props.open,
  () => {
    choice.value = 'restore'
  },
)

const previous = computed(() => (props.preview?.holdsPosition ? props.preview.previous : null))

const verdict = computed(() => {
  if (props.previewFailed) return t('book.detail.readingLog.deleteSession.unknown')
  if (!props.preview) return t('book.detail.readingLog.deleteSession.checking')
  if (!props.preview.holdsPosition) return t('book.detail.readingLog.deleteSession.stays')
  return previous.value ? t('book.detail.readingLog.deleteSession.holds') : t('book.detail.readingLog.deleteSession.holdsAlone')
})

const previousDetail = computed(() => {
  if (!previous.value) return ''
  return t('book.detail.readingLog.deleteSession.restoreHint', {
    progress: previous.value.endProgress.toFixed(1),
    date: formatDate(new Date(previous.value.endedAt), { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }),
  })
})

function handleConfirm() {
  emit('confirm', previous.value !== null && choice.value === 'restore')
}

function handleCancel() {
  emit('close')
}
</script>

<template>
  <ConfirmDialog
    :open="open"
    :title="t('book.detail.readingLog.deleteSession.title')"
    :description="t('book.detail.readingLog.deleteSession.intro')"
    :confirm-label="t('book.detail.readingLog.deleteSession.confirm')"
    :busy="busy"
    :confirm-disabled="!preview && !previewFailed"
    @confirm="handleConfirm"
    @cancel="handleCancel"
  >
    <p role="status" class="mt-4 text-sm text-foreground">{{ verdict }}</p>
    <fieldset v-if="previous" class="mt-4 space-y-2" :disabled="busy">
      <legend class="mb-2 text-sm font-medium text-foreground">{{ t('book.detail.readingLog.deleteSession.legend') }}</legend>
      <label
        class="flex cursor-pointer items-start gap-2.5 rounded-md border p-3 transition-colors focus-within:ring-2 focus-within:ring-ring"
        :class="choice === 'restore' ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/40'"
      >
        <input v-model="choice" type="radio" name="session-delete-position" value="restore" class="mt-0.5 size-4 shrink-0 accent-primary" />
        <span class="min-w-0">
          <span class="block text-sm font-medium text-foreground">{{ t('book.detail.readingLog.deleteSession.restore') }}</span>
          <span class="block text-xs text-muted-foreground">{{ previousDetail }}</span>
        </span>
      </label>
      <label
        class="flex cursor-pointer items-start gap-2.5 rounded-md border p-3 transition-colors focus-within:ring-2 focus-within:ring-ring"
        :class="choice === 'stay' ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/40'"
      >
        <input v-model="choice" type="radio" name="session-delete-position" value="stay" class="mt-0.5 size-4 shrink-0 accent-primary" />
        <span class="min-w-0">
          <span class="block text-sm font-medium text-foreground">{{ t('book.detail.readingLog.deleteSession.stay') }}</span>
          <span class="block text-xs text-muted-foreground">{{ t('book.detail.readingLog.deleteSession.stayHint') }}</span>
        </span>
      </label>
    </fieldset>
  </ConfirmDialog>
</template>
