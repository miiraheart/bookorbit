<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { ListChecks, X } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { BULK_REQUEST_MESSAGE_ROOT, installBulkRequestMessages } from '../i18n'

installBulkRequestMessages()

/** Enters or leaves select mode on a page of books. */
const props = defineProps<{ selecting: boolean }>()
const emit = defineEmits<{ start: []; stop: [] }>()
const { t } = useI18n()

function handleClick() {
  if (props.selecting) emit('stop')
  else emit('start')
}
</script>

<template>
  <Button variant="outline" size="sm" :aria-pressed="selecting" data-testid="bulk-select-toggle" @click="handleClick">
    <component :is="selecting ? X : ListChecks" class="size-4" aria-hidden="true" />
    {{ selecting ? t(`${BULK_REQUEST_MESSAGE_ROOT}.done`) : t(`${BULK_REQUEST_MESSAGE_ROOT}.select`) }}
  </Button>
</template>
