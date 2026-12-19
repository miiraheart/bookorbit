<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Sparkles } from '@lucide/vue'

import { Badge } from '@/components/ui/badge'
import { formatList } from '@/i18n/formatters'
import type { JobAiUse } from '../lib/job-ai'

/** Marks work that leans on a model: a language model for story guides, speech recognition for read-alongs. */
const props = defineProps<{ use: JobAiUse }>()
const { t } = useI18n()

const description = computed(() => {
  if (props.use.model === 'speech') return t('jobsArea.ai.speech')
  return props.use.names.length ? t('jobsArea.ai.languageNamed', { names: formatList(props.use.names) }) : t('jobsArea.ai.language')
})
</script>

<template>
  <Badge
    variant="outline"
    class="h-[18px] gap-0.5 border-[var(--pill-info)]/40 bg-[var(--pill-info)]/10 px-1.5 text-[10.5px] leading-none font-semibold tracking-[0.04em] text-[var(--pill-info)]"
    :title="description"
    data-testid="ai-badge"
  >
    <Sparkles :size="10" aria-hidden="true" />
    <span aria-hidden="true">{{ t('jobsArea.ai.label') }}</span>
    <span class="sr-only">{{ description }}</span>
  </Badge>
</template>
