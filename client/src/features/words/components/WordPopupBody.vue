<script setup lang="ts">
import { computed } from 'vue'
import { BookMarked, Check, ChevronDown, Loader2, Play, Sparkles, MessageSquareText } from '@lucide/vue'
import { WORD_STATUSES, type WordLemma } from '@bookorbit/types'
import type { WordPopupController } from '../composables/useWordPopup'
import { categoryKey, exampleParts, frequencyShare, verbFormLabel } from '../lib/word-labels'
import { useWordsI18n } from '../i18n'

const props = defineProps<{ popup: WordPopupController }>()
const { wt, d } = useWordsI18n()

const p = props.popup
const translations = computed(() => p.result.value?.translations.slice(0, 3) ?? [])
const topCount = computed(() => translations.value[0]?.count ?? 0)
const examples = computed(() => p.result.value?.examples.slice(0, 3) ?? [])
const provider = computed(() => p.result.value?.provider ?? null)

function lemmaLine(lemma: WordLemma): string {
  const parts: string[] = []
  const category = categoryKey(lemma.category)
  if (category) parts.push(wt(category))
  const form = lemma.verbForms[0]
  if (form) {
    const label = verbFormLabel(form)
    if (label.mood) parts.push(wt(label.mood))
    if (label.tense) parts.push(wt(label.tense))
    if (label.person) parts.push(wt(`person.${label.person}`))
  }
  return parts.join(', ')
}

const readings = computed(() => {
  const seen = new Set<string>()
  return (p.result.value?.lemmas ?? []).filter((lemma) => {
    const key = `${lemma.lemma}:${lemma.category}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
})

function retryTime(iso: string | null): string {
  return iso ? d(new Date(iso), { hour: '2-digit', minute: '2-digit' }) : ''
}

const chip = 'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55 disabled:opacity-50'
</script>

<template>
  <div class="space-y-3 text-sm" data-testid="word-popup-body">
    <header>
      <p class="text-lg font-semibold leading-tight text-foreground" data-testid="word-popup-word">{{ p.target.value?.word }}</p>
      <ul v-if="readings.length" class="mt-0.5 space-y-0.5 text-xs text-muted-foreground">
        <li v-for="lemma in readings.slice(0, 2)" :key="`${lemma.lemma}:${lemma.category}`">
          <span class="font-medium text-foreground">{{ lemma.lemma }}</span>
          <span v-if="lemmaLine(lemma)">, {{ lemmaLine(lemma) }}</span>
        </li>
      </ul>
      <p v-else-if="p.result.value?.phrase" class="text-xs text-muted-foreground">{{ wt('phrase') }}</p>
    </header>

    <div v-if="p.loading.value" class="flex items-center gap-2 text-muted-foreground"><Loader2 :size="14" class="animate-spin" />{{ wt('loading') }}</div>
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
        <p v-else class="text-muted-foreground">{{ wt('noTranslation') }}</p>
      </section>

      <section v-if="examples.length">
        <p class="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{{ wt('examples') }}</p>
        <ul class="space-y-2">
          <li v-for="example in examples" :key="example.source" class="leading-snug">
            <p lang="fr" class="text-foreground">
              <template v-for="(part, i) in exampleParts(example.source)" :key="i"><mark v-if="part.marked" class="rounded-sm bg-primary/15 px-0.5 text-inherit">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template>
            </p>
            <p lang="en" class="text-muted-foreground">
              <template v-for="(part, i) in exampleParts(example.target)" :key="i"><b v-if="part.marked">{{ part.text }}</b><template v-else>{{ part.text }}</template></template>
            </p>
          </li>
        </ul>
      </section>

      <details v-if="p.result.value.infinitive" class="group/conj" @toggle="p.loadConjugation()">
        <summary class="flex cursor-pointer list-none items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground [&::-webkit-details-marker]:hidden">
          {{ wt('conjugation') }} · {{ p.result.value.infinitive }}
          <ChevronDown :size="13" class="transition-transform group-open/conj:rotate-180" />
        </summary>
        <div v-if="p.conjugation.state === 'loading'" class="mt-2 flex items-center gap-2 text-muted-foreground"><Loader2 :size="14" class="animate-spin" /></div>
        <p v-else-if="p.conjugation.state === 'unavailable'" class="mt-2 text-muted-foreground">{{ wt('conjugationUnavailable') }}</p>
        <div v-else-if="p.conjugation.data" class="mt-2 grid max-h-56 grid-cols-2 gap-x-3 gap-y-2 overflow-y-auto pr-1" data-testid="word-conjugation">
          <div v-for="tense in p.conjugation.data.tenses" :key="`${tense.mood}-${tense.tense}`">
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
        :disabled="p.saving.value || p.loading.value"
        data-testid="word-save"
        @click="p.save()"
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
            :class="[chip, p.saved.value.status === status ? 'border-foreground bg-foreground text-background' : 'border-border text-foreground hover:bg-muted']"
            :aria-pressed="p.saved.value.status === status"
            @click="p.setStatus(status)"
          >
            {{ wt(`status.${status}`) }}
          </button>
        </div>
      </template>
      <button type="button" :class="[chip, 'border-border text-foreground hover:bg-muted']" :disabled="!p.aiEnabled.value || p.ai.define.loading" data-testid="word-define" @click="p.askAi('define')">
        <Loader2 v-if="p.ai.define.loading" :size="13" class="animate-spin" /><Sparkles v-else :size="13" />{{ wt('define') }}
      </button>
      <button type="button" :class="[chip, 'border-border text-foreground hover:bg-muted']" :disabled="!p.aiEnabled.value || p.ai.explain.loading" data-testid="word-explain" @click="p.askAi('explain')">
        <Loader2 v-if="p.ai.explain.loading" :size="13" class="animate-spin" /><MessageSquareText v-else :size="13" />{{ wt('explain') }}
      </button>
      <button v-if="p.canPlay.value" type="button" :class="[chip, 'border-border text-foreground hover:bg-muted']" data-testid="word-play" @click="p.play()">
        <Play :size="13" />{{ wt('play') }}
      </button>
    </div>
    <p v-if="!p.aiEnabled.value" class="text-xs text-muted-foreground">{{ wt('aiOff') }}</p>

    <section v-for="kind in (['define', 'explain'] as const)" v-show="p.ai[kind].text || p.ai[kind].error" :key="kind" class="rounded-lg border border-dashed border-border p-2.5" :data-testid="`word-ai-${kind}`">
      <p class="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{{ kind === 'define' ? wt('aiLabel') : wt('aiExplainLabel') }}</p>
      <p v-if="p.ai[kind].text" lang="fr" class="whitespace-pre-line leading-snug text-foreground">{{ p.ai[kind].text }}</p>
      <p v-else role="alert" class="text-destructive">{{ p.ai[kind].error }}</p>
    </section>

    <footer class="border-t border-border pt-2 text-[11px] text-muted-foreground">
      <p v-if="provider?.state === 'unavailable'" role="status" class="text-destructive">{{ wt('unavailable', { time: retryTime(provider.retryAt) }) }}</p>
      <p v-else-if="provider?.state === 'capped'" role="status" class="text-destructive">{{ wt('capped') }}</p>
      <p v-else>{{ wt('source') }}</p>
    </footer>
  </div>
</template>
