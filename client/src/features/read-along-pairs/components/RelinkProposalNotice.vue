<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { ArrowRightLeft, Loader2 } from '@lucide/vue'
import type { ReadAlongRelinkProposal } from '@bookorbit/types'

import { Button } from '@/components/ui/button'

const props = defineProps<{ proposal: ReadAlongRelinkProposal; canEdit: boolean; busy?: boolean }>()
const emit = defineEmits<{ accept: [proposal: ReadAlongRelinkProposal]; dismiss: [proposal: ReadAlongRelinkProposal] }>()

const { t } = useI18n()

const title = computed(() => props.proposal.toTitle ?? t('tools.readAlong.sheet.ebookNumber', { id: props.proposal.toEbookBookId }))
const message = computed(() =>
  t(props.proposal.reason === 'merged' ? 'tools.readAlong.relink.merged' : 'tools.readAlong.relink.sameFile', { title: title.value }),
)
const target = computed(() => ({ name: 'book-detail', params: { bookId: props.proposal.toEbookBookId } }))

function handleAccept(): void {
  emit('accept', props.proposal)
}

function handleDismiss(): void {
  emit('dismiss', props.proposal)
}
</script>

<template>
  <div
    class="flex flex-col gap-2 rounded-lg border border-[color-mix(in_oklch,var(--pill-warning)_40%,transparent)] bg-[color-mix(in_oklch,var(--pill-warning)_8%,transparent)] px-3 py-2 text-xs sm:flex-row sm:items-center"
    role="group"
    :aria-label="t('tools.readAlong.relink.title')"
    data-testid="read-along-relink"
  >
    <ArrowRightLeft class="hidden size-4 shrink-0 text-[var(--pill-warning)] sm:block" aria-hidden="true" />
    <div class="min-w-0 flex-1 space-y-0.5">
      <p class="font-semibold text-foreground">{{ t('tools.readAlong.relink.title') }}</p>
      <p class="text-foreground" dir="auto">
        <RouterLink :to="target" class="hover:underline" data-testid="read-along-relink-target">{{ message }}</RouterLink>
      </p>
      <p v-if="proposal.toLibraryName" class="text-muted-foreground">
        {{ t('tools.readAlong.relink.library', { library: proposal.toLibraryName }) }}
      </p>
    </div>
    <div v-if="canEdit" class="flex shrink-0 flex-wrap items-center gap-1.5">
      <Button size="sm" :disabled="busy" data-testid="read-along-relink-accept" @click="handleAccept">
        <Loader2 v-if="busy" class="animate-spin" aria-hidden="true" />{{ t('tools.readAlong.relink.accept') }}
      </Button>
      <Button size="sm" variant="outline" :disabled="busy" data-testid="read-along-relink-dismiss" @click="handleDismiss">
        {{ t('tools.readAlong.relink.dismiss') }}
      </Button>
    </div>
  </div>
</template>
