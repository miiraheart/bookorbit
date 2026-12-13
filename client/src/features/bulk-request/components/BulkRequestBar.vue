<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { BookOpen, Headphones, Layers, Loader2, Sparkles } from '@lucide/vue'
import { computed } from 'vue'
import { BULK_REQUEST_ACTIONS, type BulkRequestAction } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import { useGetCompleteAccess } from '../composables/useGetCompleteAccess'
import { BULK_REQUEST_MESSAGE_ROOT, installBulkRequestMessages } from '../i18n'

installBulkRequestMessages()

/**
 * The bar pinned under a page in select mode: how many books are picked, picking the whole page,
 * and the four requests. Hidden actions are the ones the page cannot offer (`actions`), and "Get
 * complete" for a user who may not make read-alongs.
 */
const props = withDefaults(defineProps<{ count: number; busy: boolean; canSelectPage: boolean; actions?: readonly BulkRequestAction[] }>(), {
  actions: () => BULK_REQUEST_ACTIONS,
})
const emit = defineEmits<{ selectPage: []; clear: []; run: [action: BulkRequestAction] }>()
const { t } = useI18n()
const canGetComplete = useGetCompleteAccess()
const shownActions = computed(() => props.actions.filter((action) => action !== 'complete' || canGetComplete.value))

const ICONS = { ebook: BookOpen, audiobook: Headphones, both: Layers, complete: Sparkles } as const

function handleSelectPage() {
  emit('selectPage')
}

function handleClear() {
  emit('clear')
}
</script>

<template>
  <div
    class="sticky bottom-3 z-30 mx-auto flex w-full max-w-4xl flex-wrap items-center gap-2 rounded-xl border border-border bg-background/95 p-2 shadow-lg backdrop-blur"
    role="toolbar"
    :aria-label="t(`${BULK_REQUEST_MESSAGE_ROOT}.barLabel`)"
    data-testid="bulk-request-bar"
  >
    <span class="px-2 text-sm font-medium" aria-live="polite" data-testid="bulk-request-count">{{
      t(`${BULK_REQUEST_MESSAGE_ROOT}.selected`, { count })
    }}</span>
    <Button v-if="canSelectPage" variant="ghost" size="sm" data-testid="bulk-select-page" @click="handleSelectPage">{{
      t(`${BULK_REQUEST_MESSAGE_ROOT}.selectPage`)
    }}</Button>
    <Button v-if="count > 0" variant="ghost" size="sm" data-testid="bulk-clear" @click="handleClear">{{
      t(`${BULK_REQUEST_MESSAGE_ROOT}.clear`)
    }}</Button>
    <span class="flex-1" />
    <Button
      v-for="action in shownActions"
      :key="action"
      :variant="action === 'complete' ? 'default' : 'outline'"
      size="sm"
      :disabled="count === 0 || busy"
      :title="action === 'complete' ? t(`${BULK_REQUEST_MESSAGE_ROOT}.completeHint`) : undefined"
      :data-testid="`bulk-action-${action}`"
      @click="emit('run', action)"
    >
      <Loader2 v-if="busy" class="size-4 animate-spin" aria-hidden="true" />
      <component :is="ICONS[action]" v-else class="size-4" aria-hidden="true" />
      {{ t(`${BULK_REQUEST_MESSAGE_ROOT}.actions.${action}`) }}
    </Button>
  </div>
</template>
