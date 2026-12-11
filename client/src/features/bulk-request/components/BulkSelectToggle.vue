<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { ListChecks, X } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { BULK_REQUEST_MESSAGE_ROOT, installBulkRequestMessages } from '../i18n'

installBulkRequestMessages()

/** Enters or leaves select mode on a page of books. */
defineProps<{ selecting: boolean }>()
const emit = defineEmits<{ start: []; stop: [] }>()
const { t } = useI18n()
</script>

<template>
  <Button
    variant="outline"
    size="sm"
    :aria-pressed="selecting"
    data-testid="bulk-select-toggle"
    @click="selecting ? emit('stop') : emit('start')"
  >
    <component :is="selecting ? X : ListChecks" class="size-4" aria-hidden="true" />
    {{ selecting ? t(`${BULK_REQUEST_MESSAGE_ROOT}.done`) : t(`${BULK_REQUEST_MESSAGE_ROOT}.select`) }}
  </Button>
</template>
