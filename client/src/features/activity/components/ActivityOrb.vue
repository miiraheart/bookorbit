<script setup lang="ts">
import { computed, ref } from 'vue'
import { Activity, TriangleAlert, X } from '@lucide/vue'

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useActivity } from '../composables/useActivity'
import { useActivityText } from '../i18n'
import { badgeText, dismissableIds } from '../lib/activity'
import ActivityRow from './ActivityRow.vue'

const at = useActivityText()
const open = ref(false)
const { entries, tone, allowed, failures, dismissing, dismissOlder } = useActivity(open)
const recentFailed = computed(() => failures.value.recent.length)
const olderFailed = computed(() => failures.value.older.length)
const canDismissOlder = computed(() => dismissableIds(failures.value.older).length > 0)

const visible = computed(() => allowed.value && (tone.value !== 'idle' || open.value))
const count = computed(() => entries.value.length)
const label = computed(() =>
  count.value === 0 && recentFailed.value > 0 ? at('orbFailed', { count: recentFailed.value }) : at('orb', { count: count.value }),
)
const toneClass = computed(() => {
  if (tone.value === 'running') return 'activity-orb--running border-primary/50 text-primary'
  if (tone.value === 'failed') return 'border-destructive/50 text-destructive'
  return 'border-border text-muted-foreground'
})
</script>

<template>
  <div v-if="visible" class="activity-orb-anchor fixed end-3 z-50 sm:end-6" data-testid="activity-orb">
    <Popover v-model:open="open">
      <PopoverTrigger as-child>
        <button
          type="button"
          class="activity-orb relative grid size-12 place-items-center rounded-full border bg-card shadow-lg transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          :class="toneClass"
          :aria-label="label"
          :title="label"
        >
          <span
            v-if="tone === 'running'"
            class="absolute inset-[-3px] rounded-full border-2 border-transparent border-t-primary motion-safe:animate-spin"
            aria-hidden="true"
          />
          <TriangleAlert v-if="tone === 'failed'" class="size-5" aria-hidden="true" />
          <Activity v-else class="size-5" aria-hidden="true" />
          <span
            v-if="count > 0"
            class="absolute -end-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1 text-[11px] leading-none font-semibold text-primary-foreground tabular-nums"
            aria-hidden="true"
            data-testid="activity-orb-badge"
          >
            {{ badgeText(count) }}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="end" :side-offset="10" class="w-[min(22rem,calc(100vw-1.5rem))] p-0" data-testid="activity-popover">
        <div class="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
          <h2 class="text-sm font-semibold text-foreground">{{ at('title') }}</h2>
          <button
            type="button"
            class="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            :aria-label="at('close')"
            @click="open = false"
          >
            <X class="size-4" aria-hidden="true" />
          </button>
        </div>
        <ul v-if="entries.length" class="max-h-[min(60vh,28rem)] divide-y divide-border overflow-y-auto">
          <ActivityRow v-for="entry in entries" :key="entry.id" :entry="entry" @navigate="open = false" />
        </ul>
        <p v-else class="px-3 py-4 text-[13px] text-muted-foreground">{{ at('empty') }}</p>
        <div class="flex items-center justify-between gap-2 border-t border-border px-3 py-2 text-xs">
          <span v-if="recentFailed > 0" class="inline-flex items-center gap-1 text-destructive" data-testid="activity-recent-failed">
            <TriangleAlert class="size-3.5" aria-hidden="true" />
            {{ at('failed', { count: recentFailed }) }}
          </span>
          <span v-if="olderFailed > 0" class="inline-flex items-center gap-1.5 text-muted-foreground" data-testid="activity-older-failed">
            {{ at('olderFailed', { count: olderFailed }) }}
            <button
              v-if="canDismissOlder"
              type="button"
              class="font-medium text-foreground underline underline-offset-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
              :disabled="dismissing"
              data-testid="activity-dismiss-all"
              @click="dismissOlder"
            >
              {{ at('dismissAll') }}
            </button>
          </span>
          <RouterLink
            :to="{ name: 'jobs-activity' }"
            class="ms-auto font-medium text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            @click="open = false"
          >
            {{ at('openJobs') }}
          </RouterLink>
        </div>
      </PopoverContent>
    </Popover>
  </div>
</template>

<style scoped>
.activity-orb-anchor {
  bottom: max(calc(6rem + env(safe-area-inset-bottom)), var(--tts-mini-player-clearance, 0px), var(--chapter-save-bar-clearance, 0px));
}

@media (min-width: 640px) {
  .activity-orb-anchor {
    bottom: max(1.5rem, var(--tts-mini-player-clearance, 0px), var(--chapter-save-bar-clearance, 0px));
  }
}

@media (prefers-reduced-motion: no-preference) {
  .activity-orb--running {
    animation: activity-orb-halo 2.4s ease-in-out infinite;
  }
}

@keyframes activity-orb-halo {
  0%,
  100% {
    box-shadow:
      0 0 0 0 color-mix(in oklab, var(--primary) 35%, transparent),
      0 10px 15px -3px rgb(0 0 0 / 0.1);
  }
  50% {
    box-shadow:
      0 0 0 8px color-mix(in oklab, var(--primary) 0%, transparent),
      0 10px 15px -3px rgb(0 0 0 / 0.1);
  }
}
</style>
