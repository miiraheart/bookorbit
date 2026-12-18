<script setup lang="ts">
import { computed } from 'vue'
import { BookMarked, Check, ChevronDown, Loader2, Play, Sparkles, MessageSquareText } from '@lucide/vue'
import { Permission, WORD_STATUSES } from '@bookorbit/types'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import type { WordPopupController } from '../composables/useWordPopup'
import { exampleParts, frequencyShare, posKey, verbFormLine } from '../lib/word-labels'
import { useWordsI18n } from '../i18n'

const props = defineProps<{ popup: WordPopupController }>()
const { wt, d } = useWordsI18n()

const p = props.popup
const translations = computed(() => p.result.value?.translations.slice(0, 3) ?? [])
const topCount = computed(() => Math.max(0, ...translations.value.map((tr) => tr.count)))
const examples = computed(() => p.result.value?.examples.slice(0, 3) ?? [])
const provider = computed(() => p.result.value?.provider ?? null)

const { hasPermission } = usePermissions()
const managesAi = computed(() => hasPermission(Permission.ManageAppSettings))

/** What Reverso said about the word: its infinitive when it differs, part of speech and verb form. */
const reading = computed(() => {
  const r = p.result.value
  if (!r || r.phrase) return null
  const key = posKey(r.pos)
  const pos = key ? wt(key) : r.pos
  const form = r.verbForms[0]
  return {
    lemma: r.lemma.toLowerCase() === r.word.toLowerCase() ? null : r.lemma,
    detail: [pos, form ? verbFormLine(form) : null].filter(Boolean).join(', '),
  }
})

/** The verb reading set aside, e.g. "Also a verb form: Indicatif Présent, tu, of étoiler". */
const alsoVerb = computed(() => {
  const also = p.result.value?.alsoVerb
  const form = also?.verbForms[0]
  return also && form ? wt('alsoVerb', { form: verbFormLine(form), infinitive: also.infinitive }) : null
})

function handleSave() {
  void p.save()
}

function handleDefine() {
  void p.askAi('define')
}

function handleExplain() {
  void p.askAi('explain')
}

function handlePlay() {
  void p.play()
}

function handleClose() {
  p.close()
}

function handleRetry() {
  void p.retry()
}

function retryTime(iso: string | null): string {
  return iso ? d(new Date(iso), { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : ''
}

const chip =
  'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55 disabled:opacity-50'
</script>

<template>
  <div class="space-y-3 text-sm" data-testid="word-popup-body">
    <header>
      <p class="text-lg font-semibold leading-tight text-foreground" data-testid="word-popup-word">{{ p.target.value?.word }}</p>
      <p v-if="reading && (reading.lemma || reading.detail)" class="mt-0.5 text-xs text-muted-foreground" data-testid="word-reading">
        <span v-if="reading.lemma" class="font-medium text-foreground">{{ reading.lemma }}</span>
        <span v-if="reading.lemma && reading.detail">, </span>
        <span v-if="reading.detail">{{ reading.detail }}</span>
      </p>
      <p v-else-if="p.result.value?.phrase" class="text-xs text-muted-foreground">{{ wt('phrase') }}</p>
      <p v-if="alsoVerb" class="mt-0.5 text-[11px] text-muted-foreground" data-testid="word-also-verb">{{ alsoVerb }}</p>
    </header>

    <div v-if="p.loading.value" class="flex items-center gap-2 text-muted-foreground">
      <Loader2 :size="14" class="animate-spin" />{{ wt('loading') }}
    </div>
    <p v-else-if="p.error.value" role="alert" class="text-destructive">{{ p.error.value }}</p>

    <template v-else-if="p.result.value">
      <section>
        <p class="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{{ wt('translations') }}</p>
        <ul v-if="translations.length" class="space-y-1" data-testid="word-translations">
          <li v-for="tr in translations" :key="tr.text" class="flex items-center gap-2">
            <span class="w-32 shrink-0 truncate font-medium text-foreground">{{ tr.text }}</span>
            <span class="h-1.5 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
              <span class="block h-full rounded-full bg-primary/70" :style="{ width: `${frequencyShare(tr.count, topCount) * 100}%` }" />
            </span>
          </li>
        </ul>
        <p v-else-if="provider?.state !== 'unavailable'" class="text-muted-foreground">{{ wt('noTranslation') }}</p>
      </section>

      <section v-if="examples.length">
        <p class="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{{ wt('examples') }}</p>
        <ul class="space-y-2">
          <li v-for="example in examples" :key="example.source" class="leading-snug">
            <p lang="fr" class="text-foreground">
              <template v-for="(part, i) in exampleParts(example.source)" :key="i"
                ><mark v-if="part.marked" class="rounded-sm bg-primary/15 px-0.5 text-inherit">{{ part.text }}</mark
                ><template v-else>{{ part.text }}</template></template
              >
            </p>
            <p lang="en" class="text-muted-foreground">
              <template v-for="(part, i) in exampleParts(example.target)" :key="i"
                ><b v-if="part.marked">{{ part.text }}</b
                ><template v-else>{{ part.text }}</template></template
              >
            </p>
          </li>
        </ul>
      </section>

      <details v-if="p.result.value.conjugation" class="group/conj">
        <summary
          class="flex cursor-pointer list-none items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground [&::-webkit-details-marker]:hidden"
        >
          {{ wt('conjugation') }} · {{ p.result.value.conjugation.infinitive }}
          <ChevronDown :size="13" class="transition-transform group-open/conj:rotate-180" />
        </summary>
        <div class="mt-2 grid max-h-56 grid-cols-2 gap-x-3 gap-y-2 overflow-y-auto pr-1" data-testid="word-conjugation">
          <div v-for="tense in p.result.value.conjugation.tenses" :key="`${tense.mood}-${tense.tense}`">
            <p class="text-xs font-semibold text-foreground">{{ tense.mood }} {{ tense.mood === tense.tense ? '' : tense.tense }}</p>
            <p v-for="form in tense.forms" :key="form" class="text-xs text-muted-foreground">{{ form }}</p>
          </div>
        </div>
      </details>
    </template>

    <div class="flex flex-wrap gap-2 pt-1">
      <button
        v-if="!p.saved.value"
        type="button"
        :class="[chip, 'border-primary bg-primary text-primary-foreground hover:bg-primary/90']"
        :disabled="p.saving.value || p.loading.value || !p.canSave.value"
        :title="p.result.value && !p.canSave.value ? wt('saveNeedsReverso') : undefined"
        data-testid="word-save"
        @click="handleSave"
      >
        <Loader2 v-if="p.saving.value" :size="13" class="animate-spin" />
        <BookMarked v-else :size="13" />
        {{ wt('save') }}
      </button>
      <template v-else>
        <span :class="[chip, 'border-primary/40 text-primary']"><Check :size="13" />{{ wt('saved') }}</span>
        <div class="flex gap-1" role="group" :aria-label="wt('statusLabel')">
          <button
            v-for="status in WORD_STATUSES"
            :key="status"
            type="button"
            :class="[
              chip,
              p.saved.value.status === status ? 'border-foreground bg-foreground text-background' : 'border-border text-foreground hover:bg-muted',
            ]"
            :aria-pressed="p.saved.value.status === status"
            @click="p.setStatus(status)"
          >
            {{ wt(`status.${status}`) }}
          </button>
        </div>
      </template>
      <template v-if="p.aiEnabled.value">
        <button
          type="button"
          :class="[chip, 'border-border text-foreground hover:bg-muted']"
          :disabled="p.ai.define.loading"
          data-testid="word-define"
          @click="handleDefine"
        >
          <Loader2 v-if="p.ai.define.loading" :size="13" class="animate-spin" /><Sparkles v-else :size="13" />{{ wt('define') }}
        </button>
        <button
          type="button"
          :class="[chip, 'border-border text-foreground hover:bg-muted']"
          :disabled="p.ai.explain.loading"
          data-testid="word-explain"
          @click="handleExplain"
        >
          <Loader2 v-if="p.ai.explain.loading" :size="13" class="animate-spin" /><MessageSquareText v-else :size="13" />{{ wt('explain') }}
        </button>
      </template>
      <button
        v-if="p.canPlay.value"
        type="button"
        :class="[chip, 'border-border text-foreground hover:bg-muted']"
        data-testid="word-play"
        @click="handlePlay"
      >
        <Play :size="13" />{{ wt('play') }}
      </button>
    </div>
    <p v-if="!p.aiEnabled.value" class="flex items-start gap-1.5 text-xs text-muted-foreground" data-testid="word-ai-off">
      <Sparkles :size="13" class="mt-px shrink-0" />
      <span>
        {{ wt('aiOff') }}
        <RouterLink
          v-if="managesAi"
          :to="{ name: 'settings-admin-ai' }"
          class="font-medium text-foreground underline decoration-border underline-offset-2 hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          data-testid="word-ai-enable"
          @click="handleClose"
        >
          {{ wt('aiEnable') }}
        </RouterLink>
        <template v-else>{{ wt('aiAskAdmin') }}</template>
      </span>
    </p>

    <section
      v-for="kind in ['define', 'explain'] as const"
      v-show="p.ai[kind].text || p.ai[kind].error"
      :key="kind"
      class="rounded-lg border border-dashed border-border p-2.5"
      :data-testid="`word-ai-${kind}`"
    >
      <p class="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        {{ kind === 'define' ? wt('aiLabel') : wt('aiExplainLabel') }}
      </p>
      <p v-if="p.ai[kind].text" lang="fr" class="whitespace-pre-line leading-snug text-foreground">{{ p.ai[kind].text }}</p>
      <p v-else role="alert" class="text-destructive">{{ p.ai[kind].error }}</p>
    </section>

    <footer class="border-t border-border pt-2 text-[11px] text-muted-foreground">
      <div v-if="provider?.state === 'unavailable'" role="status" class="flex flex-wrap items-center gap-x-2 gap-y-1 text-destructive">
        <span>{{ wt('unavailable', { time: retryTime(provider.retryAt) }) }} {{ wt('saveNeedsReverso') }}</span>
        <button
          type="button"
          class="font-medium text-foreground underline decoration-border underline-offset-2 hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          :disabled="p.loading.value"
          data-testid="word-retry"
          @click="handleRetry"
        >
          {{ wt('tryNow') }}
        </button>
      </div>
      <p v-else>{{ wt('source') }}</p>
    </footer>
  </div>
</template>
