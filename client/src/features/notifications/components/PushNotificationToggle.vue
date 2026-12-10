<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { BellRing, Send } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'
import { usePushNotifications, type TestPushOutcome } from '../composables/usePushNotifications'

const { t } = useI18n()
const { support, permission, enabled, busy, refresh, enable, disable, sendTest } = usePushNotifications()

const testing = ref(false)
const testOutcome = ref<TestPushOutcome | null>(null)

const IOS_STEPS = ['iosStepSafari', 'iosStepShare', 'iosStepAdd', 'iosStepOpen'] as const

onMounted(() => {
  void refresh()
})

const hint = computed(() => {
  if (support.value === 'insecure') return t('notifications.preferences.push.insecure')
  if (support.value === 'unsupported') return t('notifications.preferences.push.unsupported')
  if (permission.value === 'denied') return t('notifications.preferences.push.blocked')
  return t('notifications.preferences.push.deviceToggleHint')
})

const testMessage = computed(() => {
  const outcome = testOutcome.value
  if (!outcome) return null
  if (outcome.kind === 'disabled') return t('notifications.preferences.push.testDisabled')
  if (outcome.kind === 'failed') return t('notifications.preferences.push.testFailed')
  if (outcome.result.devices === 0) return t('notifications.preferences.push.testNoDevices')
  return t('notifications.preferences.push.testResult', { ...outcome.result })
})

function handleToggle(next: boolean) {
  testOutcome.value = null
  if (next) {
    void enable().then((outcome) => {
      if (outcome === 'enabled') toast.success(t('notifications.preferences.push.enabled'))
      else if (outcome === 'denied') toast.error(t('notifications.preferences.push.blocked'))
      else if (outcome === 'no-worker') toast.error(t('notifications.preferences.push.noWorker'))
      else toast.error(t('notifications.preferences.push.enableFailed'))
    })
    return
  }
  void disable().then((ok) => {
    if (ok) toast.success(t('notifications.preferences.push.disabled'))
    else toast.error(t('notifications.preferences.push.disableFailed'))
  })
}

async function handleTest() {
  testing.value = true
  try {
    testOutcome.value = await sendTest({ title: t('notifications.preferences.push.testTitle'), body: t('notifications.preferences.push.testBody') })
  } finally {
    testing.value = false
  }
}
</script>

<template>
  <div class="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card shadow-xs">
    <div class="flex items-center justify-between gap-4 px-4 py-4 md:px-5 md:py-5">
      <div class="flex min-w-0 max-w-2xl items-start gap-2.5">
        <BellRing :size="16" class="mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div class="min-w-0">
          <p class="settings-label">{{ t('notifications.preferences.push.deviceToggle') }}</p>
          <p v-if="support !== 'ios-install'" class="settings-hint" data-testid="push-hint">{{ hint }}</p>
        </div>
      </div>
      <ToggleSwitch
        v-if="support === 'supported'"
        :model-value="enabled"
        :disabled="busy || permission === 'denied'"
        :aria-label="t('notifications.preferences.push.deviceToggle')"
        class="shrink-0"
        data-testid="push-device-toggle"
        @update:model-value="handleToggle"
      />
    </div>

    <div v-if="support === 'ios-install'" class="px-4 py-4 md:px-5" data-testid="push-ios-install">
      <p class="settings-label">{{ t('notifications.preferences.push.iosTitle') }}</p>
      <p class="settings-hint">{{ t('notifications.preferences.push.iosIntro') }}</p>
      <ol class="mt-2 list-decimal space-y-1 ps-5 text-sm text-foreground">
        <li v-for="step in IOS_STEPS" :key="step">{{ t(`notifications.preferences.push.${step}`) }}</li>
      </ol>
    </div>

    <div class="flex flex-wrap items-center justify-between gap-3 px-4 py-3 md:px-5">
      <p class="settings-hint mt-0 min-w-0 flex-1" role="status" data-testid="push-test-result">{{ testMessage ?? '' }}</p>
      <Button variant="outline" size="sm" type="button" :disabled="testing" data-testid="push-test-button" @click="handleTest">
        <Send :size="14" aria-hidden="true" />
        {{ testing ? t('notifications.preferences.push.testSending') : t('notifications.preferences.push.testButton') }}
      </Button>
    </div>
  </div>
</template>
