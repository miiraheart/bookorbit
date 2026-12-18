<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, Copy, Loader2, PlugZap } from '@lucide/vue'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'
import { copyToClipboard } from '@/lib/clipboard'
import { useAnki } from '../composables/useAnki'
import { AnkiConnectError, corsConfigLine } from '../lib/anki-connect'
import { useWordsI18n } from '../i18n'

const { wt } = useWordsI18n()
const anki = useAnki()
const testing = ref(false)
const outcome = ref<{ ok: boolean; text: string } | null>(null)
const copied = ref(false)

const origin = typeof window === 'undefined' ? 'https://bookorbit.example.com' : window.location.origin
const corsLine = computed(() => corsConfigLine(origin))

async function test() {
  testing.value = true
  outcome.value = null
  try {
    outcome.value = { ok: true, text: wt('anki.testOk', { version: await anki.test() }) }
  } catch (error) {
    const failure = error instanceof AnkiConnectError ? error.failure : 'bad-response'
    outcome.value = { ok: false, text: wt(`anki.failure.${failure}`, { message: error instanceof Error ? error.message : '' }) }
  } finally {
    testing.value = false
  }
}

async function copy() {
  copied.value = await copyToClipboard(corsLine.value)
  setTimeout(() => (copied.value = false), 1500)
}

const field = 'mt-1 h-9 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground'
</script>

<template>
  <div class="space-y-5" data-testid="words-anki-settings">
    <div>
      <h2 class="text-base font-semibold text-foreground">{{ wt('anki.title') }}</h2>
      <p class="mt-1 text-sm text-muted-foreground">{{ wt('anki.intro') }}</p>
    </div>

    <p v-if="anki.unsupported.value" role="alert" class="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm text-foreground">{{ wt('anki.safari') }}</p>

    <div class="grid gap-3 sm:grid-cols-2">
      <label class="block text-xs font-medium text-muted-foreground">{{ wt('anki.url') }}<input v-model="anki.prefs.value.url" :class="field" spellcheck="false" /></label>
      <label class="block text-xs font-medium text-muted-foreground">{{ wt('anki.deck') }}<input v-model="anki.prefs.value.deck" :class="field" /></label>
      <label class="block text-xs font-medium text-muted-foreground sm:col-span-2">
        {{ wt('anki.apiKey') }}<input v-model="anki.prefs.value.apiKey" type="password" autocomplete="off" :class="field" />
      </label>
    </div>

    <div class="flex items-center justify-between gap-3">
      <span id="anki-send-on-save" class="text-sm text-foreground">{{ wt('anki.sendOnSave') }}</span>
      <ToggleSwitch v-model="anki.prefs.value.sendOnSave" aria-labelledby="anki-send-on-save" />
    </div>

    <div class="flex flex-wrap items-center gap-3">
      <button type="button" class="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-sm text-primary-foreground disabled:opacity-50" :disabled="testing" data-testid="anki-test" @click="test">
        <Loader2 v-if="testing" :size="15" class="animate-spin" /><PlugZap v-else :size="15" />{{ wt('anki.test') }}
      </button>
      <p v-if="outcome" role="status" class="text-sm" :class="outcome.ok ? 'text-success' : 'text-destructive'" data-testid="anki-test-result">{{ outcome.text }}</p>
    </div>

    <div class="rounded-lg border border-border p-3">
      <p class="text-sm text-foreground">{{ wt('anki.corsHelp') }}</p>
      <div class="mt-2 flex items-start gap-2">
        <code class="min-w-0 flex-1 overflow-x-auto whitespace-pre rounded bg-muted px-2 py-1.5 text-xs" data-testid="anki-cors-line">{{ corsLine }}</code>
        <button type="button" class="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-border px-2 text-xs hover:bg-muted" @click="copy">
          <Check v-if="copied" :size="13" /><Copy v-else :size="13" />{{ copied ? wt('anki.copied') : wt('anki.copy') }}
        </button>
      </div>
    </div>

    <p class="text-sm text-muted-foreground">{{ wt('anki.iphone') }}</p>
  </div>
</template>
