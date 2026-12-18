<script setup lang="ts">
import { computed, ref } from 'vue'
import { Bookmark } from '@lucide/vue'
import type { CompanionCut, CompanionJump, CompanionPositionRequest, CompanionSection } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import { useCompanionText } from '../composables/useCompanionText'
import CompanionPositionSheet from './CompanionPositionSheet.vue'

/** Where she is in the book, why, and the way to change it. */
const props = defineProps<{ cut: CompanionCut; pendingJump: CompanionJump | null; sections: CompanionSection[]; saving: boolean }>()
const emit = defineEmits<{ set: [request: CompanionPositionRequest] }>()

const { ct, positionLabel } = useCompanionText()
const picking = ref(false)

const label = computed(() => positionLabel(props.cut, props.sections))
const canPick = computed(() => props.sections.length > 0)

function handleOpen() {
  picking.value = true
}

function handlePickingChange(value: boolean) {
  picking.value = value
}

function handlePick(s: number | 'whole') {
  picking.value = false
  emit('set', s === 'whole' ? { mode: 'whole' } : { mode: 'section', s })
}

function handleJumpYes() {
  if (props.pendingJump) emit('set', { mode: 'accept-jump', s: props.pendingJump.s })
}

function handleJumpNo() {
  if (props.pendingJump) emit('set', { mode: 'refuse-jump', s: props.pendingJump.s })
}

function handleReset() {
  emit('set', { mode: 'clear' })
}
</script>

<template>
  <section
    class="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border bg-card px-3.5 py-3"
    data-testid="companion-position-bar"
  >
    <Bookmark class="size-4 shrink-0 text-primary" aria-hidden="true" />
    <div class="min-w-0 flex-1">
      <p class="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{{ ct('position.label') }}</p>
      <p class="text-sm font-semibold text-foreground" data-testid="companion-position-label">{{ label }}</p>
      <p class="text-[12px] leading-snug text-muted-foreground" data-testid="companion-position-reason">{{ ct(`position.reasons.${cut.reason}`) }}</p>
    </div>
    <div class="flex flex-wrap gap-2">
      <Button
        v-if="cut.reason === 'set-by-you'"
        variant="ghost"
        size="sm"
        :disabled="saving"
        data-testid="companion-position-reset"
        @click="handleReset"
      >
        {{ ct('position.reset') }}
      </Button>
      <Button v-if="canPick" variant="outline" size="sm" :disabled="saving" data-testid="companion-position-change" @click="handleOpen">
        {{ ct('position.change') }}
      </Button>
    </div>
    <div
      v-if="pendingJump"
      class="flex w-full flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-primary/30 bg-primary/8 px-3 py-2"
      role="status"
      data-testid="companion-position-jump"
    >
      <p class="min-w-0 flex-1 text-[13px] text-foreground">{{ ct('position.jump', { number: pendingJump.number }) }}</p>
      <Button variant="ghost" size="sm" :disabled="saving" data-testid="companion-jump-no" @click="handleJumpNo">{{ ct('position.jumpNo') }}</Button>
      <Button size="sm" :disabled="saving" data-testid="companion-jump-yes" @click="handleJumpYes">{{ ct('position.jumpYes') }}</Button>
    </div>
    <CompanionPositionSheet :open="picking" :sections="sections" :cut="cut" :saving="saving" @update:open="handlePickingChange" @pick="handlePick" />
  </section>
</template>
