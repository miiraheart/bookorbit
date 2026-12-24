<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'
import type { BookFileExtensionPreviewItem } from '@bookorbit/types'

import { Badge } from '@/components/ui/badge'
import PathDiffLine from '@/features/tools/bulk-rename/components/PathDiffLine.vue'
import SelectionCheckbox from '@/features/tools/bulk-rename/components/SelectionCheckbox.vue'
import { FILE_CONTENT_PROBLEM_KEYS } from '@/features/book/lib/file-content-problem'

const props = defineProps<{ item: BookFileExtensionPreviewItem; selected: boolean; disabled: boolean }>()
const emit = defineEmits<{ toggle: [fileId: number] }>()

const { t } = useI18n()

const title = computed(() => props.item.title ?? t('tools.fileTypes.untitled'))
const ready = computed(() => props.item.status === 'ready')
const bookLink = computed(() => ({ name: 'book-detail', params: { bookId: props.item.bookId }, query: { tab: 'files' } }))
const problemLabel = computed(() => t(FILE_CONTENT_PROBLEM_KEYS[props.item.contentProblem].label))
const statusLabel = computed(() => t(`tools.fileTypes.status.${props.item.status}`))
const reason = computed(() => (ready.value ? null : t(`tools.fileTypes.reason.${props.item.status}`)))

function handleToggle(): void {
  if (!props.disabled) emit('toggle', props.item.fileId)
}
</script>

<template>
  <li class="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-muted/30" :data-status="item.status">
    <SelectionCheckbox
      v-if="ready"
      class="mt-0.5"
      :state="selected ? 'all' : 'none'"
      :label="t('tools.fileTypes.row.select', { title })"
      @toggle="handleToggle"
    />
    <span v-else class="size-4 shrink-0" aria-hidden="true" />
    <div class="min-w-0 flex-1 space-y-1">
      <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
        <RouterLink
          :to="bookLink"
          class="truncate text-sm font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {{ title }}
        </RouterLink>
        <Badge variant="outline">{{ problemLabel }}</Badge>
      </div>
      <p class="truncate text-xs text-muted-foreground">{{ item.libraryName }}</p>
      <PathDiffLine :from="item.currentRelPath" :to="item.newRelPath" class="block" />
      <p v-if="reason" class="text-xs text-muted-foreground">{{ reason }}</p>
    </div>
    <Badge :variant="ready ? 'secondary' : 'outline'" class="shrink-0">{{ statusLabel }}</Badge>
  </li>
</template>
