<script setup lang="ts">
import { computed } from 'vue'
import {
  MAX_RELEASE_PATIENCE_DAYS,
  RELEASE_ALERT_MODES,
  RELEASE_FOUND_ACTIONS,
  RELEASE_LOWER_RANK_ACTIONS,
  type BookRequestMediaKind,
  type ReleaseProfileSettings,
  type ReleaseTier,
} from '@bookorbit/types'
import { useReleaseWishText } from '../i18n'

/**
 * How one medium's profile behaves for a watched book: the rank that satisfies it, which releases
 * alert, what a lower rank does, patience and what happens when the wish is found. Stored now and
 * acted on by watches; requests never read it, which the hint says plainly.
 */
const props = defineProps<{
  mediaKind: BookRequestMediaKind
  settings: ReleaseProfileSettings
  tiers: readonly Pick<ReleaseTier, 'id' | 'name'>[]
}>()

const emit = defineEmits<{ update: [mediaKind: BookRequestMediaKind, settings: ReleaseProfileSettings] }>()

const wt = useReleaseWishText()

const ALERT_LABELS = { every: 'alertEvery', atOrAbove: 'alertAtOrAbove', cutoff: 'alertCutoff' } as const
const LOWER_LABELS = { ignore: 'lowerIgnore', tell: 'lowerTell', takeAndWatch: 'lowerTake' } as const
const FOUND_LABELS = { alert: 'foundAlert', alertAndDownload: 'foundDownload' } as const

const ranks = computed(() => props.tiers.map((tier, index) => ({ rank: index + 1, label: wt('settings.rankOption', { rank: index + 1, name: tier.name }) })))
const idPrefix = `release-wish-${props.mediaKind}`

function update(patch: Partial<ReleaseProfileSettings>) {
  emit('update', props.mediaKind, { ...props.settings, ...patch })
}

function selected(event: Event): string {
  return (event.target as HTMLSelectElement).value
}

function handlePatience(event: Event) {
  const raw = (event.target as HTMLInputElement).value.trim()
  const days = Number(raw)
  update({ patienceDays: raw === '' || !Number.isInteger(days) || days < 1 ? null : Math.min(days, MAX_RELEASE_PATIENCE_DAYS) })
}
</script>

<template>
  <section class="mt-2 rounded-md border border-dashed border-border px-2.5 py-2" :data-wish-settings="mediaKind">
    <h4 class="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{{ wt('settings.heading') }}</h4>
    <p class="mt-0.5 text-xs text-muted-foreground">{{ wt('settings.hint') }}</p>

    <p v-if="tiers.length === 0" class="mt-2 text-xs text-muted-foreground" data-no-tiers>{{ wt('settings.noTiers') }}</p>

    <div v-else class="mt-2 grid gap-2 sm:grid-cols-2">
      <label :for="`${idPrefix}-cutoff`" class="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
        {{ wt('settings.cutoff') }}
        <select
          :id="`${idPrefix}-cutoff`"
          :value="settings.cutoffRank"
          data-cutoff
          class="min-w-0 rounded-md border border-input bg-background px-1.5 py-1 text-xs text-foreground"
          @change="update({ cutoffRank: Number(selected($event)) })"
        >
          <option v-for="entry in ranks" :key="entry.rank" :value="entry.rank">{{ entry.label }}</option>
        </select>
      </label>

      <label :for="`${idPrefix}-alert`" class="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
        {{ wt('settings.alertMode') }}
        <select
          :id="`${idPrefix}-alert`"
          :value="settings.alertMode"
          data-alert-mode
          class="min-w-0 rounded-md border border-input bg-background px-1.5 py-1 text-xs text-foreground"
          @change="update({ alertMode: selected($event) as ReleaseProfileSettings['alertMode'] })"
        >
          <option v-for="mode in RELEASE_ALERT_MODES" :key="mode" :value="mode">{{ wt(`settings.${ALERT_LABELS[mode]}`) }}</option>
        </select>
      </label>

      <label v-if="settings.alertMode === 'atOrAbove'" :for="`${idPrefix}-alert-rank`" class="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
        {{ wt('settings.alertMinRank') }}
        <select
          :id="`${idPrefix}-alert-rank`"
          :value="settings.alertMinRank"
          data-alert-rank
          class="min-w-0 rounded-md border border-input bg-background px-1.5 py-1 text-xs text-foreground"
          @change="update({ alertMinRank: Number(selected($event)) })"
        >
          <option v-for="entry in ranks" :key="entry.rank" :value="entry.rank">{{ entry.label }}</option>
        </select>
      </label>

      <label :for="`${idPrefix}-lower`" class="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
        {{ wt('settings.lowerRank') }}
        <select
          :id="`${idPrefix}-lower`"
          :value="settings.lowerRank"
          data-lower-rank
          class="min-w-0 rounded-md border border-input bg-background px-1.5 py-1 text-xs text-foreground"
          @change="update({ lowerRank: selected($event) as ReleaseProfileSettings['lowerRank'] })"
        >
          <option v-for="action in RELEASE_LOWER_RANK_ACTIONS" :key="action" :value="action">{{ wt(`settings.${LOWER_LABELS[action]}`) }}</option>
        </select>
      </label>

      <label :for="`${idPrefix}-found`" class="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
        {{ wt('settings.foundAction') }}
        <select
          :id="`${idPrefix}-found`"
          :value="settings.foundAction"
          data-found-action
          class="min-w-0 rounded-md border border-input bg-background px-1.5 py-1 text-xs text-foreground"
          @change="update({ foundAction: selected($event) as ReleaseProfileSettings['foundAction'] })"
        >
          <option v-for="action in RELEASE_FOUND_ACTIONS" :key="action" :value="action">{{ wt(`settings.${FOUND_LABELS[action]}`) }}</option>
        </select>
      </label>

      <label :for="`${idPrefix}-patience`" class="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
        {{ wt('settings.patience') }}
        <input
          :id="`${idPrefix}-patience`"
          :value="settings.patienceDays ?? ''"
          type="number"
          min="1"
          :max="MAX_RELEASE_PATIENCE_DAYS"
          data-patience
          :aria-describedby="`${idPrefix}-patience-hint`"
          class="w-24 rounded-md border border-input bg-background px-1.5 py-1 text-xs tabular-nums text-foreground"
          @change="handlePatience"
        />
        <span :id="`${idPrefix}-patience-hint`" class="text-[11px]">{{ wt('settings.patienceHint') }}</span>
      </label>
    </div>
  </section>
</template>
