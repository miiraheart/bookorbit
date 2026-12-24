<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { Button } from '@/components/ui/button'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'
import { useReadAloudPreferences } from '@/features/read-aloud/composables/useReadAloudPreferences'
import { BULK_REQUEST_MESSAGE_ROOT, installBulkRequestMessages } from '../i18n'

installBulkRequestMessages()

/** The reader's own setting: queue the read-along of every ebook and audiobook pair made from now on. Off by default. */
const { t } = useI18n()
const preferences = useReadAloudPreferences()

const unknown = computed(() => !preferences.loaded.value || preferences.loadFailed.value)

function handleRetry() {
  void preferences.load()
}

async function handleUpdate(value: boolean) {
  if (!(await preferences.saveAutoBuildPairs(value))) toast.error(t(`${BULK_REQUEST_MESSAGE_ROOT}.autoBuild.failed`))
}

onMounted(() => void preferences.load())
</script>

<template>
  <div class="flex shrink-0 items-start justify-between gap-3 rounded-lg border border-border px-3 py-2" data-testid="read-along-auto-build">
    <div class="min-w-0">
      <p class="text-[13px] font-medium text-foreground">{{ t(`${BULK_REQUEST_MESSAGE_ROOT}.autoBuild.label`) }}</p>
      <p class="text-[12px] text-muted-foreground">{{ t(`${BULK_REQUEST_MESSAGE_ROOT}.autoBuild.hint`) }}</p>
      <div v-if="preferences.loadFailed.value" class="mt-1 flex flex-wrap items-center gap-2" role="alert">
        <p class="text-[12px] text-destructive">{{ t(`${BULK_REQUEST_MESSAGE_ROOT}.autoBuild.loadFailed`) }}</p>
        <Button size="sm" variant="outline" data-testid="read-along-auto-build-retry" @click="handleRetry">{{ t('common.retry') }}</Button>
      </div>
    </div>
    <ToggleSwitch
      :model-value="preferences.autoBuildPairs.value"
      :disabled="unknown || preferences.saving.value"
      :aria-label="t(`${BULK_REQUEST_MESSAGE_ROOT}.autoBuild.label`)"
      @update:model-value="handleUpdate"
    />
  </div>
</template>
