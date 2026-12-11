<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import { BellPlus, X } from '@lucide/vue'
import type { SeriesFollowPromptItem } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import { errorMessage } from '@/lib/api-json'
import { declineFollowPrompt, fetchFollowPrompts } from '../api/watches.api'
import { SERIES_CATALOG_MESSAGE_ROOT, installSeriesCatalogMessages } from '../i18n'

installSeriesCatalogMessages()

/** "Follow this series?" cards: asked after she finishes a book, never followed for her. */
const emit = defineEmits<{ changed: [] }>()
const { t } = useI18n()
function st(key: string, params: Record<string, unknown> = {}): string {
  return t(`${SERIES_CATALOG_MESSAGE_ROOT}.${key}`, params)
}
const router = useRouter()
const prompts = ref<SeriesFollowPromptItem[]>([])

async function load() {
  try {
    prompts.value = await fetchFollowPrompts()
  } catch {
    prompts.value = []
  }
}

async function handleDecline(prompt: SeriesFollowPromptItem) {
  try {
    await declineFollowPrompt(prompt.id)
    prompts.value = prompts.value.filter((entry) => entry.id !== prompt.id)
    emit('changed')
  } catch (reason) {
    toast.error(errorMessage(reason, `${SERIES_CATALOG_MESSAGE_ROOT}.saveFailed`))
  }
}

function handleFollow(prompt: SeriesFollowPromptItem) {
  void router.push({ name: 'series-detail', params: { seriesId: prompt.seriesId }, query: { follow: '1' } })
}

onMounted(() => void load())
</script>

<template>
  <div v-if="prompts.length" class="space-y-2" data-testid="series-follow-prompts">
    <article v-for="prompt in prompts.slice(0, 3)" :key="prompt.id" class="flex items-start gap-3 rounded-xl border border-primary/30 bg-primary/5 p-3 text-sm" data-testid="series-follow-prompt">
      <BellPlus class="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
      <div class="min-w-0 flex-1">
        <p class="font-medium">{{ st('mySeries.followPrompt.title', { series: prompt.seriesName }) }}</p>
        <p class="text-muted-foreground">
          {{
            prompt.bookTitle
              ? st('mySeries.followPrompt.body', { book: prompt.bookTitle, remaining: prompt.remaining })
              : st('mySeries.followPrompt.bodyNoBook', { remaining: prompt.remaining })
          }}
        </p>
      </div>
      <Button size="sm" @click="handleFollow(prompt)">{{ st('mySeries.followPrompt.follow') }}</Button>
      <Button size="sm" variant="ghost" :aria-label="st('mySeries.followPrompt.notNow')" @click="handleDecline(prompt)">
        <X class="size-4" aria-hidden="true" />
      </Button>
    </article>
  </div>
</template>
