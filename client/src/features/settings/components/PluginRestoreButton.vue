<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Loader2, RotateCcw } from '@lucide/vue'
import type { IndexerPluginBackup } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

/**
 * Puts back the plugin version kept from before its last change. An icon beside a row's other
 * plugin controls, or a labelled button where a plugin that would not load has nothing else.
 * Must sit inside a `TooltipProvider` when it is the icon.
 */
const props = defineProps<{
  backup: IndexerPluginBackup
  busy?: boolean
  restoring?: boolean
  labelled?: boolean
}>()

const emit = defineEmits<{ restore: [backup: IndexerPluginBackup] }>()
const { t } = useI18n()

const label = computed(() =>
  props.backup.version
    ? t('settings.system.requests.indexers.plugins.restoreVersion', { version: props.backup.version })
    : t('settings.system.requests.indexers.plugins.restorePrevious'),
)

function handleRestore() {
  emit('restore', props.backup)
}
</script>

<template>
  <Button v-if="labelled" size="sm" variant="outline" :disabled="busy || restoring" @click="handleRestore">
    <Loader2 v-if="restoring" class="animate-spin" aria-hidden="true" />
    <RotateCcw v-else :size="15" aria-hidden="true" />
    {{ label }}
  </Button>
  <Tooltip v-else>
    <TooltipTrigger as-child>
      <Button size="icon-sm" variant="outline" :disabled="busy || restoring" :aria-label="label" @click="handleRestore">
        <Loader2 v-if="restoring" class="animate-spin" aria-hidden="true" />
        <RotateCcw v-else :size="15" aria-hidden="true" />
      </Button>
    </TooltipTrigger>
    <TooltipContent>{{ label }}</TooltipContent>
  </Tooltip>
</template>
