<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { Loader2, Sparkles } from '@lucide/vue'
import type { BulkRequestItemPayload } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import { BOOK_SUGGESTED_ACTION_CLASS } from '@/features/book/lib/book-action-class'
import { useBulkRequestRun } from '../composables/useBulkRequestRun'
import { BULK_REQUEST_MESSAGE_ROOT } from '../i18n'
import BulkResultSheet from './BulkResultSheet.vue'

/**
 * "Get complete" for one book: whichever of its ebook and audiobook is missing is requested, and
 * once both are on the shelf they are linked, paired and made into a read-along.
 */
const props = withDefaults(defineProps<{ payload: BulkRequestItemPayload; variant?: 'outline' | 'suggested' }>(), { variant: 'outline' })
const { t } = useI18n()
const run = useBulkRequestRun()

function handleClick() {
  void run.send('complete', [props.payload])
}

function handleClose() {
  run.close()
}
</script>

<template>
  <button
    v-if="variant === 'suggested'"
    type="button"
    :class="BOOK_SUGGESTED_ACTION_CLASS"
    :disabled="run.sending.value"
    :title="t(`${BULK_REQUEST_MESSAGE_ROOT}.completeHint`)"
    data-testid="get-complete"
    @click="handleClick"
  >
    <Loader2 v-if="run.sending.value" :size="15" class="relative z-10 motion-safe:animate-spin" aria-hidden="true" />
    <Sparkles v-else :size="15" class="relative z-10 text-primary" aria-hidden="true" />
    <span class="relative z-10">{{ run.sending.value ? t(`${BULK_REQUEST_MESSAGE_ROOT}.getComplete.busy`) : t(`${BULK_REQUEST_MESSAGE_ROOT}.getComplete.action`) }}</span>
  </button>
  <Button
    v-else
    variant="outline" size="sm" :disabled="run.sending.value" :title="t(`${BULK_REQUEST_MESSAGE_ROOT}.completeHint`)" data-testid="get-complete" @click="handleClick">
    <Loader2 v-if="run.sending.value" class="size-4 animate-spin" aria-hidden="true" />
    <Sparkles v-else class="size-4" aria-hidden="true" />
    {{ run.sending.value ? t(`${BULK_REQUEST_MESSAGE_ROOT}.getComplete.busy`) : t(`${BULK_REQUEST_MESSAGE_ROOT}.getComplete.action`) }}
  </Button>
  <BulkResultSheet v-if="run.batch.value" :batch="run.batch.value" :open="run.open.value" @close="handleClose" />
</template>
