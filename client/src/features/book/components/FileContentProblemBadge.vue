<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { BookFileContentProblem } from '@bookorbit/types'
import { Badge } from '@/components/ui/badge'
import { FILE_CONTENT_PROBLEM_KEYS } from '@/features/book/lib/file-content-problem'

defineProps<{ problem: BookFileContentProblem }>()

const { t } = useI18n()
</script>

<template>
  <Badge variant="outline" class="border-destructive/40 text-destructive" :title="t(FILE_CONTENT_PROBLEM_KEYS[problem].sentence)">
    {{ t(FILE_CONTENT_PROBLEM_KEYS[problem].label) }}
  </Badge>
</template>
