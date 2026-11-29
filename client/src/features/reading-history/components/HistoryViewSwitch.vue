<script setup lang="ts">
import { useI18n } from 'vue-i18n'

defineProps<{ current: 'books' | 'sessions' }>()

const { t } = useI18n()

const LINK = 'inline-flex h-7 items-center rounded-[5px] px-2.5 text-[11.5px] font-semibold transition-colors'
const ACTIVE = `${LINK} bg-background text-foreground shadow-xs`
const IDLE = `${LINK} text-muted-foreground hover:text-foreground`
</script>

<template>
  <nav class="flex h-8 shrink-0 items-center gap-0.5 rounded-md border border-border bg-muted/40 p-0.5" :aria-label="t('readingHistory.views.label')">
    <RouterLink :to="{ name: 'reading-history' }" :class="current === 'books' ? ACTIVE : IDLE" :aria-current="current === 'books' ? 'page' : undefined">
      {{ t('readingHistory.views.books') }}
    </RouterLink>
    <RouterLink
      :to="{ name: 'reading-sessions' }"
      :class="current === 'sessions' ? ACTIVE : IDLE"
      :aria-current="current === 'sessions' ? 'page' : undefined"
      data-test="history-view-sessions"
    >
      {{ t('readingHistory.views.sessions') }}
    </RouterLink>
  </nav>
</template>
