<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, Copy, Loader2, PlugZap } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'
import SettingsPageHeader from '@/features/settings/SettingsPageHeader.vue'
import { copyToClipboard } from '@/lib/clipboard'
import { SECRET_INPUT_ATTRS } from '@/lib/secret-input'
import { useAnki } from '../composables/useAnki'
import { AnkiConnectError, corsConfigLine } from '../lib/anki-connect'
import { useWordsI18n } from '../i18n'

const { wt } = useWordsI18n()
const anki = useAnki()
const prefs = anki.prefs
const testing = ref(false)
const outcome = ref<{ ok: boolean; text: string } | null>(null)
const copied = ref(false)

const corsLine = computed(() => corsConfigLine(window.location.origin))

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
</script>

<template>
  <div class="space-y-5" data-testid="words-anki-settings">
    <SettingsPageHeader :title="wt('anki.title')" :subtitle="wt('anki.intro')" />

    <p v-if="anki.unsupported.value" role="alert" class="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm text-foreground">
      {{ wt('anki.safari') }}
    </p>

    <div class="grid gap-3 sm:grid-cols-2">
      <label class="block space-y-1 text-xs font-medium text-muted-foreground">
        <span>{{ wt('anki.url') }}</span>
        <Input v-model="prefs.url" spellcheck="false" data-testid="anki-url" />
      </label>
      <label class="block space-y-1 text-xs font-medium text-muted-foreground">
        <span>{{ wt('anki.deck') }}</span>
        <Input v-model="prefs.deck" data-testid="anki-deck" />
      </label>
      <label class="block space-y-1 text-xs font-medium text-muted-foreground sm:col-span-2">
        <span>{{ wt('anki.apiKey') }}</span>
        <Input v-model="prefs.apiKey" v-bind="SECRET_INPUT_ATTRS" type="text" class="input-secret" data-testid="anki-key" />
      </label>
    </div>

    <div class="flex items-center justify-between gap-3">
      <span id="anki-send-on-save" class="text-sm text-foreground">{{ wt('anki.sendOnSave') }}</span>
      <ToggleSwitch v-model="prefs.sendOnSave" aria-labelledby="anki-send-on-save" />
    </div>

    <div class="flex flex-wrap items-center gap-3">
      <Button :disabled="testing" data-testid="anki-test" @click="test">
        <Loader2 v-if="testing" :size="15" class="animate-spin" /><PlugZap v-else :size="15" />{{ wt('anki.test') }}
      </Button>
      <p v-if="outcome" role="status" class="text-sm" :class="outcome.ok ? 'text-success' : 'text-destructive'" data-testid="anki-test-result">
        {{ outcome.text }}
      </p>
    </div>

    <div class="rounded-lg border border-border p-3">
      <p class="text-sm text-foreground">{{ wt('anki.corsHelp') }}</p>
      <div class="mt-2 flex items-start gap-2">
        <code class="min-w-0 flex-1 overflow-x-auto whitespace-pre rounded bg-muted px-2 py-1.5 text-xs" data-testid="anki-cors-line">{{
          corsLine
        }}</code>
        <Button variant="outline" size="sm" @click="copy">
          <Check v-if="copied" :size="13" /><Copy v-else :size="13" />{{ copied ? wt('anki.copied') : wt('anki.copy') }}
        </Button>
      </div>
    </div>

    <p class="text-sm text-muted-foreground">{{ wt('anki.iphone') }}</p>
  </div>
</template>
