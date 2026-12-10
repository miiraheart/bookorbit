<script setup lang="ts">
import { MAX_RELEASE_CONDITION_VALUES, MAX_RELEASE_WORD_LENGTH, type ReleaseProductionWish, type ReleaseTierConditions } from '@bookorbit/types'
import ChipInput from '@/components/ui/ChipInput.vue'
import { useReleaseWishText } from '../i18n'

/**
 * The edition conditions of one tier: production, narrators, abridgement, publisher and words. Each
 * change is sent up as a patch; an emptied list or an unticked box is sent as undefined, so the tier
 * stops stating that condition rather than stating an empty one.
 */
const props = defineProps<{
  tierId: string
  conditions: ReleaseTierConditions
  isAudio: boolean
}>()

const emit = defineEmits<{ patch: [conditions: Partial<ReleaseTierConditions>] }>()

const wt = useReleaseWishText()

type ListKey = 'narrators' | 'excludeNarrators' | 'publishers' | 'mustContain' | 'mustNotContain'

const AUDIO_LISTS: ListKey[] = ['narrators', 'excludeNarrators', 'publishers']
const WORD_LISTS: ListKey[] = ['mustContain', 'mustNotContain']

function normalizeEntry(raw: string): string | null {
  const value = raw.trim().replace(/\s+/g, ' ')
  return value === '' || value.length > MAX_RELEASE_WORD_LENGTH ? null : value
}

function handleList(key: ListKey, values: string[]) {
  const unique = [...new Map(values.map((value) => [value.toLowerCase(), value])).values()].slice(0, MAX_RELEASE_CONDITION_VALUES)
  emit('patch', { [key]: unique.length > 0 ? unique : undefined })
}

function handleProduction(event: Event) {
  const value = (event.target as HTMLSelectElement).value
  emit('patch', { production: value === '' ? undefined : (value as ReleaseProductionWish) })
}

function handleUnabridged(event: Event) {
  emit('patch', { unabridgedOnly: (event.target as HTMLInputElement).checked ? true : undefined })
}

function placeholderFor(key: ListKey): string {
  return wt(WORD_LISTS.includes(key) ? 'conditions.wordsPlaceholder' : 'conditions.namesPlaceholder')
}

const lists = (props.isAudio ? [...AUDIO_LISTS, ...WORD_LISTS] : WORD_LISTS).map((key) => ({ key, id: `${props.tierId}-${key}` }))
</script>

<template>
  <fieldset class="grid gap-2 rounded-md border border-border px-2.5 py-2" data-edition-conditions>
    <legend class="px-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
      {{ wt('conditions.heading') }}
    </legend>

    <div v-if="isAudio" class="flex flex-wrap items-center gap-x-4 gap-y-2">
      <label class="flex items-center gap-1.5 text-xs text-muted-foreground">
        {{ wt('conditions.production') }}
        <select
          :value="conditions.production ?? ''"
          class="rounded-md border border-input bg-background px-1.5 py-1 text-xs text-foreground"
          data-production
          @change="handleProduction"
        >
          <option value="">{{ wt('conditions.productionAny') }}</option>
          <option value="dramatized">{{ wt('conditions.productionDramatized') }}</option>
          <option value="singleNarrator">{{ wt('conditions.productionSingle') }}</option>
        </select>
      </label>

      <label class="flex items-center gap-1.5 text-xs text-muted-foreground">
        <input type="checkbox" class="accent-primary" data-unabridged :checked="conditions.unabridgedOnly === true" @change="handleUnabridged" />
        {{ wt('conditions.unabridgedOnly') }}
      </label>
    </div>

    <div class="grid gap-2 sm:grid-cols-2">
      <div v-for="list in lists" :key="list.key" class="flex min-w-0 flex-col items-stretch gap-1" :data-list="list.key">
        <label :for="list.id" class="text-xs text-muted-foreground">{{ wt(`conditions.${list.key}`) }}</label>
        <ChipInput
          :input-id="list.id"
          :model-value="conditions[list.key] ?? []"
          :placeholder="placeholderFor(list.key)"
          :normalize="normalizeEntry"
          @update:model-value="handleList(list.key, $event)"
        />
      </div>
    </div>
  </fieldset>
</template>
