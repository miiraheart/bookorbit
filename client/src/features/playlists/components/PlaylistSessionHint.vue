<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { DashboardScrollerResponse } from '@bookorbit/types'
import { api } from '@/lib/api'
import { usePlaylistPlayback } from '../composables/usePlaylistPlayback'
import { usePlaylistText } from '../i18n'

/** Under the player and reader title: the Play all session and what comes next, else the queue's next book. */
const props = defineProps<{ bookId: number }>()

const pt = usePlaylistText()
const { session } = usePlaylistPlayback()
const queueNext = ref<string | null>(null)

const active = computed(() => (session.value?.queue[0]?.bookId === props.bookId ? session.value : null))
const next = computed(() => active.value?.queue[1]?.title ?? null)

onMounted(async () => {
  if (active.value) return
  try {
    const res = await api('/api/v1/dashboard/scrollers/next-up?limit=2')
    if (!res.ok) return
    const books = ((await res.json()) as DashboardScrollerResponse).books
    queueNext.value = books.find((book) => book.id !== props.bookId)?.title ?? null
  } catch {
    // The hint is extra; the player works without it.
  }
})
</script>

<template>
  <p v-if="active" class="truncate text-xs opacity-70" data-testid="playlist-session-hint">
    {{ next ? pt('play.hintNext', { name: active.name, title: next }) : pt('play.hintLast', { name: active.name }) }}
  </p>
  <p v-else-if="queueNext" class="truncate text-xs opacity-70" data-testid="queue-next-hint">{{ pt('upNext.offer', { title: queueNext }) }}</p>
</template>
