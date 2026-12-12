<script setup lang="ts">
import { computed } from 'vue'
import { Sparkles } from '@lucide/vue'

import { formatList } from '@/i18n/formatters'
import type { JobAiUse } from '@/features/jobs/lib/job-ai'
import { useActivityText } from '../i18n'

const props = defineProps<{ use: JobAiUse }>()
const at = useActivityText()

const description = computed(() => {
  if (props.use.model === 'speech') return at('aiSpeech')
  return props.use.names.length ? at('aiLanguageNamed', { names: formatList(props.use.names) }) : at('aiLanguage')
})
</script>

<template>
  <span
    class="inline-flex h-[18px] shrink-0 items-center gap-0.5 rounded-full border border-[var(--pill-info)]/40 bg-[var(--pill-info)]/10 px-1.5 text-[10.5px] leading-none font-semibold tracking-[0.04em] text-[var(--pill-info)]"
    :title="description"
    data-testid="ai-badge"
  >
    <Sparkles :size="10" aria-hidden="true" />
    <span aria-hidden="true">{{ at('ai') }}</span>
    <span class="sr-only">{{ description }}</span>
  </span>
</template>
