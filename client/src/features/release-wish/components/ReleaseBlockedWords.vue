<script setup lang="ts">
import { MAX_RELEASE_BLOCKED_WORDS, MAX_RELEASE_WORD_LENGTH } from '@bookorbit/types'
import ChipInput from '@/components/ui/ChipInput.vue'
import { useReleaseWishText } from '../i18n'

defineProps<{ words: string[] }>()

const emit = defineEmits<{ update: [words: string[]] }>()

const wt = useReleaseWishText()
const INPUT_ID = 'release-blocked-words'

function normalizeEntry(raw: string): string | null {
  const value = raw.trim().replace(/\s+/g, ' ')
  return value === '' || value.length > MAX_RELEASE_WORD_LENGTH ? null : value
}

function handleWords(values: string[]) {
  emit('update', [...new Map(values.map((value) => [value.toLowerCase(), value])).values()].slice(0, MAX_RELEASE_BLOCKED_WORDS))
}
</script>

<template>
  <div class="grid gap-1" data-blocked-words>
    <label :for="INPUT_ID" class="text-xs font-medium text-foreground">{{ wt('blocked.heading') }}</label>
    <p :id="`${INPUT_ID}-hint`" class="settings-hint">{{ wt('blocked.hint') }}</p>
    <ChipInput
      :input-id="INPUT_ID"
      :model-value="words"
      :placeholder="wt('blocked.placeholder')"
      :normalize="normalizeEntry"
      :described-by="`${INPUT_ID}-hint`"
      @update:model-value="handleWords"
    />
  </div>
</template>
