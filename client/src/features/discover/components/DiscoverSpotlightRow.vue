<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { BookRequestMediaKind, DiscoverItem, DiscoverShelfData } from '@bookorbit/types'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'
import DiscoverShelfRow from './DiscoverShelfRow.vue'

/** Award winners as the standard cards, each with its prize as a badge, and a chip per prize to narrow the shelf. */
const props = defineProps<{ shelf: DiscoverShelfData; canRequest: boolean; requestingKey: string | null }>()
const emit = defineEmits<{ open: [item: DiscoverItem]; request: [item: DiscoverItem, kind: BookRequestMediaKind] }>()

const { t } = useI18n()
function dt(key: string, params: Record<string, unknown> = {}): string {
  return t(`${DISCOVER_MESSAGE_ROOT}.${key}`, params)
}

const prize = ref<string | null>(null)
const shown = computed(() => (prize.value ? props.shelf.items.filter((item) => item.award?.key === prize.value) : props.shelf.items))

function handlePrize(key: string | null) {
  prize.value = key
}

function handleOpen(item: DiscoverItem) {
  emit('open', item)
}

function handleRequest(item: DiscoverItem, kind: BookRequestMediaKind) {
  emit('request', item, kind)
}
</script>

<template>
  <div class="flex flex-col gap-3">
    <div
      v-if="shelf.prizes.length > 1"
      class="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] max-sm:-me-(--shell-gap) sm:[mask-image:linear-gradient(to_right,#000_calc(100%_-_2rem),transparent)] sm:pe-8 [&::-webkit-scrollbar]:hidden"
      role="group"
      :aria-label="dt('prizesLabel')"
      data-testid="discover-prize-chips"
    >
      <button
        v-for="chip in [{ key: null, name: dt('prizesAll') }, ...shelf.prizes]"
        :key="chip.key ?? 'all'"
        type="button"
        class="h-7 shrink-0 rounded-full border px-2.5 text-xs whitespace-nowrap transition-colors"
        :class="prize === chip.key ? 'border-primary bg-primary text-primary-foreground' : 'border-border hover:bg-accent'"
        :aria-pressed="prize === chip.key"
        @click="handlePrize(chip.key)"
      >
        {{ chip.name }}
      </button>
    </div>
    <DiscoverShelfRow :items="shown" :can-request="canRequest" :requesting-key="requestingKey" @open="handleOpen" @request="handleRequest" />
  </div>
</template>
