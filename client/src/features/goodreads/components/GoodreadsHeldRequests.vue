<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { X } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import type { HeldRequest } from '../lib/bulk'
import { GOODREADS_MESSAGE_ROOT } from '../i18n'

/**
 * The books a bulk request held back because a copy on the shelf may already be each of them, listed
 * after the run so none is requested twice without somebody looking: open the copy, or ask anyway.
 */
defineProps<{ held: HeldRequest[]; busy: boolean }>()
const emit = defineEmits<{ requestAnyway: [entry: HeldRequest]; dismiss: [] }>()

const { t } = useI18n()

function copyText(entry: HeldRequest): string {
  const title = entry.refusal.title?.trim()
  if (!title) return t('bookRequests.search.possiblyInLibrary')
  return t('bookRequests.search.possiblyOwnedKind', { title, kind: t(`bookRequests.mediaKind.${entry.refusal.mediaKind}`) })
}

const LINK_CLASS =
  'shrink-0 rounded-xs font-medium text-foreground underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60'

function handleDismiss() {
  emit('dismiss')
}
</script>

<template>
  <section v-if="held.length > 0" class="space-y-2 rounded-xl border border-border bg-card p-4" role="status" data-testid="goodreads-held">
    <div class="flex items-start gap-3">
      <div class="min-w-0 flex-1 space-y-0.5">
        <p class="text-sm font-medium text-foreground">{{ t(`${GOODREADS_MESSAGE_ROOT}.heldTitle`, { count: held.length }) }}</p>
        <p class="text-sm text-muted-foreground">{{ t(`${GOODREADS_MESSAGE_ROOT}.heldDescription`) }}</p>
      </div>
      <Button
        variant="ghost"
        size="sm"
        :aria-label="t(`${GOODREADS_MESSAGE_ROOT}.heldDismiss`)"
        data-testid="goodreads-held-dismiss"
        @click="handleDismiss"
      >
        <X class="size-4" aria-hidden="true" />
      </Button>
    </div>
    <ul class="divide-y divide-border">
      <li
        v-for="entry in held"
        :key="`${entry.row.source}|${entry.row.key}|${entry.kind}`"
        class="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 text-sm"
        data-testid="goodreads-held-row"
      >
        <span class="min-w-0 flex-1 break-words">
          <span class="font-medium text-foreground">{{ entry.row.title }}</span>
          <span class="block text-muted-foreground">{{ copyText(entry) }}</span>
        </span>
        <RouterLink v-if="entry.refusal.bookId !== null" :to="{ name: 'book-detail', params: { bookId: entry.refusal.bookId } }" :class="LINK_CLASS">
          {{ t('bookRequests.missingFormat.open') }}
        </RouterLink>
        <button type="button" :class="LINK_CLASS" :disabled="busy" data-testid="goodreads-held-anyway" @click="emit('requestAnyway', entry)">
          {{ t('bookRequests.search.requestAnywayAction') }}
        </button>
      </li>
    </ul>
  </section>
</template>
