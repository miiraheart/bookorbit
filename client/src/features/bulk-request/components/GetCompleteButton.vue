<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { Loader2, Sparkles } from '@lucide/vue'
import type { BulkRequestItemPayload } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import { useBulkRequestRun } from '../composables/useBulkRequestRun'
import { useGetCompleteAccess } from '../composables/useGetCompleteAccess'
import { BULK_REQUEST_MESSAGE_ROOT } from '../i18n'
import BulkResultSheet from './BulkResultSheet.vue'
import BulkRequestConfirm from './BulkRequestConfirm.vue'

/**
 * "Get complete" for one book: whichever of its ebook and audiobook is missing is requested, and
 * once both are on the shelf they are linked, paired and made into a read-along.
 */
const props = defineProps<{ payload: BulkRequestItemPayload }>()
const { t } = useI18n()
const run = useBulkRequestRun()
const canGetComplete = useGetCompleteAccess()

function handleClick() {
  void run.send('complete', [props.payload])
}

function handleClose() {
  run.close()
}
function handleConfirmSend() {
  run.confirm()
}

function handleCancelSend() {
  run.cancel()
}
</script>

<template>
  <Button
    v-if="canGetComplete"
    variant="outline"
    size="sm"
    :disabled="run.sending.value"
    :title="t(`${BULK_REQUEST_MESSAGE_ROOT}.completeHint`)"
    data-testid="get-complete"
    @click="handleClick"
  >
    <Loader2 v-if="run.sending.value" class="size-4 animate-spin" aria-hidden="true" />
    <Sparkles v-else class="size-4" aria-hidden="true" />
    {{ run.sending.value ? t(`${BULK_REQUEST_MESSAGE_ROOT}.getComplete.busy`) : t(`${BULK_REQUEST_MESSAGE_ROOT}.getComplete.action`) }}
  </Button>
  <BulkResultSheet :batch="run.batch.value" :open="run.open.value" @close="handleClose" />
  <BulkRequestConfirm :confirmation="run.confirming.value" @confirm="handleConfirmSend" @cancel="handleCancelSend" />
</template>
