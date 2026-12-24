<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { Loader2, PlugZap } from '@lucide/vue'
import type { DiscoverSourceStatus, DiscoverSourceTest } from '@bookorbit/types'
import { errorMessage } from '@/lib/api-json'
import { testDiscoverSource } from '../api/discover.api'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'

/**
 * Under a source on the sources page: its own outbound proxy, for a source with a host of its own, and "Test",
 * one request through that path showing the HTTP status and whether a challenge came back.
 */
const props = defineProps<{ source: DiscoverSourceStatus; saving: boolean }>()
const emit = defineEmits<{ proxy: [url: string] }>()

const { t } = useI18n()
const dt = (key: string, params: Record<string, unknown> = {}) => t(`${DISCOVER_MESSAGE_ROOT}.${key}`, params)

const draft = ref('')
const testing = ref(false)
const result = ref<DiscoverSourceTest | null>(null)

const resultText = computed(() => {
  const test = result.value
  if (!test) return null
  const parts = [
    test.status === null ? dt('sources.test.noAnswer', { error: test.error ?? '' }) : dt('sources.test.status', { status: test.status }),
    dt(test.challenge ? 'sources.test.challengeYes' : 'sources.test.challengeNo'),
    dt(test.viaProxy ? 'sources.test.viaProxy' : 'sources.test.direct'),
    dt('sources.test.ms', { ms: test.ms }),
  ]
  return parts.join(' · ')
})

function handleRemove() {
  emit('proxy', '')
}

function handleSave() {
  emit('proxy', draft.value.trim())
}

// The typed address stays until the source shows it saved, so a refused save loses nothing.
watch(
  () => props.source.proxy,
  (proxy) => {
    if (proxy) draft.value = ''
  },
)

async function handleTest() {
  testing.value = true
  try {
    result.value = await testDiscoverSource(props.source.key)
  } catch (reason) {
    toast.error(errorMessage(reason, `${DISCOVER_MESSAGE_ROOT}.sources.test.failed`))
  } finally {
    testing.value = false
  }
}
</script>

<template>
  <div class="mt-1.5 flex flex-col gap-1.5" :data-testid="`discover-source-tools-${source.key}`">
    <p v-if="source.proxy" class="text-xs text-muted-foreground" data-testid="discover-source-proxy">
      {{ dt('sources.proxy.through', { proxy: source.proxy }) }}
      <button type="button" class="ml-1 underline hover:text-foreground" :disabled="saving" @click="handleRemove">
        {{ dt('sources.proxy.remove') }}
      </button>
    </p>
    <form v-else-if="source.proxyable" class="flex gap-2" data-testid="discover-source-proxy-form" @submit.prevent="handleSave">
      <input
        v-model="draft"
        type="text"
        inputmode="url"
        autocomplete="off"
        spellcheck="false"
        class="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm"
        :placeholder="dt('sources.proxy.placeholder')"
        :aria-label="dt('sources.proxy.label')"
      />
      <button
        type="submit"
        class="h-8 rounded-md border border-input px-3 text-sm hover:bg-muted disabled:opacity-50"
        :disabled="saving || !draft.trim()"
      >
        {{ dt('sources.proxy.save') }}
      </button>
    </form>
    <div class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        class="inline-flex h-7 items-center gap-1.5 rounded-md border border-input px-2 text-xs hover:bg-muted disabled:opacity-50"
        :disabled="testing"
        :data-testid="`discover-source-test-${source.key}`"
        @click="handleTest"
      >
        <Loader2 v-if="testing" class="size-3.5 animate-spin" aria-hidden="true" />
        <PlugZap v-else class="size-3.5" aria-hidden="true" />{{ dt('sources.test.button') }}
      </button>
      <span
        v-if="resultText"
        class="text-xs"
        :class="result?.challenge || result?.status === null || (result?.status ?? 0) >= 400 ? 'text-destructive' : 'text-muted-foreground'"
        role="status"
        data-testid="discover-source-test-result"
        >{{ resultText }}</span
      >
    </div>
  </div>
</template>
