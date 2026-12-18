<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { BookRequestMediaKind } from '@bookorbit/types'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import type { BulkRequestConfirmation } from '../composables/useBulkRequestRun'
import { BULK_REQUEST_MESSAGE_ROOT, installBulkRequestMessages } from '../i18n'

/**
 * What a bulk request or "Get complete" is about to do, before anything is sent: how many books and
 * formats, whether the requests skip approval, and which formats are already on the shelf (a
 * "complete" links the book with that copy).
 */
const props = defineProps<{ confirmation: BulkRequestConfirmation | null }>()
const emit = defineEmits<{ confirm: []; cancel: [] }>()

installBulkRequestMessages()
const { t } = useI18n()
const ct = (key: string, params: Record<string, unknown> = {}) => t(`${BULK_REQUEST_MESSAGE_ROOT}.confirm.${key}`, params)

const preview = computed(() => props.confirmation?.preview ?? null)
const complete = computed(() => props.confirmation?.action === 'complete')

const title = computed(() => (preview.value ? ct(complete.value ? 'titleComplete' : 'title', { count: preview.value.books }) : ''))

const formatNames = computed(() => {
  const formats = preview.value?.formats ?? []
  return formats.length === 2 ? ct('formats.both') : formats.map((kind) => ct(`formats.${kind}`)).join('')
})

const description = computed(() => (preview.value ? ct('requests', { count: preview.value.toRequest, formats: formatNames.value }) : ''))

function shelfLine(kind: BookRequestMediaKind, certain: boolean): string {
  return ct(certain ? 'shelfFormat' : 'shelfFormatMaybe', { format: ct(`kind.${kind}`) })
}

function handleConfirm() {
  emit('confirm')
}

function handleCancel() {
  emit('cancel')
}
</script>

<template>
  <ConfirmDialog
    :open="confirmation !== null"
    :title="title"
    :description="description"
    :confirm-label="complete ? ct('confirmComplete') : ct('confirm')"
    :cancel-label="ct('cancel')"
    :destructive="false"
    @confirm="handleConfirm"
    @cancel="handleCancel"
  >
    <div v-if="preview" class="mt-3 space-y-2 text-sm text-foreground" data-testid="bulk-confirm">
      <p>{{ preview.autoApproved ? ct('autoApproved') : ct('needsApproval') }}</p>
      <p v-if="preview.joined > 0">{{ ct('joined', { count: preview.joined }) }}</p>
      <div v-if="preview.onShelf.length > 0" data-testid="bulk-confirm-on-shelf">
        <p>{{ complete ? ct('onShelfLinked') : ct('onShelfSkipped') }}</p>
        <ul class="mt-1 max-h-40 list-disc space-y-0.5 overflow-y-auto ps-5 text-muted-foreground">
          <li v-for="copy in preview.onShelf" :key="`${copy.key}-${copy.mediaKind}`" class="break-words">
            {{ copy.title }} ({{ shelfLine(copy.mediaKind, copy.certain) }})
          </li>
        </ul>
      </div>
    </div>
  </ConfirmDialog>
</template>
