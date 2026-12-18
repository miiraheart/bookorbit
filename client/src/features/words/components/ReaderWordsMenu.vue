<script setup lang="ts">
import { computed } from 'vue'
import { toast } from 'vue-sonner'
import { useRouter } from 'vue-router'
import { Check, GraduationCap, Languages, ListChecks, Square } from '@lucide/vue'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useWordSession } from '../composables/useWordSession'
import { useWordsI18n } from '../i18n'

const props = defineProps<{ underline: boolean }>()
const router = useRouter()
const emit = defineEmits<{ 'update:underline': [value: boolean] }>()

const { wt, d } = useWordsI18n()
const session = useWordSession()
const running = computed(() => session.active.value)

async function toggleLesson() {
  try {
    if (running.value) {
      await session.stop()
      toast.success(wt('lesson.stopped'))
    } else {
      await session.start(wt('lesson.defaultTitle', { date: d(new Date(), { day: 'numeric', month: 'long' }) }))
      toast.success(wt('lesson.started'))
    }
  } catch (error) {
    toast.error(error instanceof Error ? error.message : String(error))
  }
}

const item = 'flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-muted'
function handleUnderline() {
  emit('update:underline', !props.underline)
}

function handleOpenWords() {
  void router.push({ name: 'words' })
}
</script>

<template>
  <DropdownMenu>
    <DropdownMenuTrigger as-child>
      <button class="viewer-btn relative" :class="running ? '!text-primary' : ''" :aria-label="wt('lesson.menu')" data-testid="reader-words-menu">
        <Languages :size="18" />
        <span v-if="running" class="absolute right-1 top-1 size-2 rounded-full bg-primary" aria-hidden="true" />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" :collision-padding="8" class="w-64">
      <p v-if="running" class="px-2 py-1.5 text-xs text-muted-foreground">{{ wt('lesson.active', { title: running.title }) }}</p>
      <DropdownMenuItem :class="item" data-testid="reader-lesson-toggle" @select="toggleLesson">
        <Square v-if="running" :size="15" /><GraduationCap v-else :size="15" />
        {{ running ? wt('lesson.stop') : wt('lesson.start') }}
      </DropdownMenuItem>
      <DropdownMenuItem :class="item" @select="handleUnderline">
        <Check v-if="props.underline" :size="15" /><span v-else class="size-[15px]" />
        {{ wt('lesson.underline') }}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem :class="item" data-testid="reader-open-words" @select="handleOpenWords">
        <ListChecks :size="15" />
        {{ wt('lesson.openPage') }}
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
