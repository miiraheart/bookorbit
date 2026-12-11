<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { ArrowDown, ArrowUp, Loader2, SlidersHorizontal } from '@lucide/vue'
import { DISCOVER_SHELF_KEYS, type DiscoverShelfKey, type DiscoverShelfPreferences } from '@bookorbit/types'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { errorMessage } from '@/lib/api-json'
import { saveDiscoverPreferences } from '../api/discover.api'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'

/** Her shelves: shown or hidden, in her order, for every tab. Saved with her other preferences. */
const props = defineProps<{ preferences: DiscoverShelfPreferences }>()
const emit = defineEmits<{ saved: [preferences: DiscoverShelfPreferences] }>()

const { t } = useI18n()
function dt(key: string, params: Record<string, unknown> = {}): string {
  return t(`${DISCOVER_MESSAGE_ROOT}.${key}`, params)
}

const open = ref(false)
const saving = ref(false)
const order = ref<DiscoverShelfKey[]>([])
const hidden = ref<Set<DiscoverShelfKey>>(new Set())

function reset(from: Pick<DiscoverShelfPreferences, 'order' | 'hidden'>) {
  order.value = [...from.order]
  hidden.value = new Set(from.hidden)
}

reset(props.preferences)
watch(open, (next) => {
  if (next) reset(props.preferences)
})

function name(key: DiscoverShelfKey): string {
  return dt(`shelves.${key}`, { title: '…', genre: dt('customize.eachGenre') })
}

function move(index: number, by: -1 | 1) {
  const next = [...order.value]
  const key = next[index]
  if (key === undefined) return
  next.splice(index, 1)
  next.splice(index + by, 0, key)
  order.value = next
}

function handleUp(index: number) {
  move(index, -1)
}

function handleDown(index: number) {
  move(index, 1)
}

function handleToggle(key: DiscoverShelfKey) {
  const next = new Set(hidden.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  hidden.value = next
}

function handleDefault() {
  reset({ order: [...DISCOVER_SHELF_KEYS], hidden: [] })
}

async function handleSave() {
  saving.value = true
  try {
    const saved = await saveDiscoverPreferences({ order: order.value, hidden: order.value.filter((key) => hidden.value.has(key)) })
    toast.success(dt('customize.saved'))
    open.value = false
    emit('saved', saved)
  } catch (reason) {
    toast.error(errorMessage(reason, 'discover.customize.failed'))
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Sheet v-model:open="open">
    <SheetTrigger as-child>
      <button
        type="button"
        class="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-border px-3 text-sm transition-colors hover:bg-accent"
        data-testid="discover-customize"
      >
        <SlidersHorizontal class="size-4" aria-hidden="true" />{{ dt('customize.button') }}
      </button>
    </SheetTrigger>
    <SheetContent side="right" class="flex w-full flex-col gap-0 p-0 sm:max-w-md" data-testid="discover-customize-sheet">
      <SheetHeader class="border-b border-border p-4">
        <SheetTitle>{{ dt('customize.title') }}</SheetTitle>
        <SheetDescription>{{ dt('customize.description') }}</SheetDescription>
      </SheetHeader>
      <ol class="flex-1 overflow-y-auto p-2">
        <li v-for="(key, index) in order" :key="key" class="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-muted/60" :data-testid="`discover-customize-${key}`">
          <label class="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-sm">
            <input type="checkbox" class="size-4 accent-primary" :checked="!hidden.has(key)" :aria-label="dt('customize.shown', { name: name(key) })" @change="handleToggle(key)" />
            <span class="truncate" :class="hidden.has(key) ? 'text-muted-foreground line-through' : ''">{{ name(key) }}</span>
          </label>
          <button type="button" class="flex size-7 items-center justify-center rounded-md hover:bg-muted disabled:opacity-30" :disabled="index === 0" :aria-label="dt('customize.up', { name: name(key) })" @click="handleUp(index)">
            <ArrowUp class="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="flex size-7 items-center justify-center rounded-md hover:bg-muted disabled:opacity-30"
            :disabled="index === order.length - 1"
            :aria-label="dt('customize.down', { name: name(key) })"
            @click="handleDown(index)"
          >
            <ArrowDown class="size-4" aria-hidden="true" />
          </button>
        </li>
      </ol>
      <div class="flex items-center justify-between gap-2 border-t border-border p-4">
        <button type="button" class="h-9 rounded-md px-3 text-sm text-muted-foreground hover:bg-muted hover:text-foreground" @click="handleDefault">{{ dt('customize.reset') }}</button>
        <button
          type="button"
          class="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          :disabled="saving"
          data-testid="discover-customize-save"
          @click="handleSave"
        >
          <Loader2 v-if="saving" class="size-4 animate-spin" aria-hidden="true" />{{ dt('customize.save') }}
        </button>
      </div>
    </SheetContent>
  </Sheet>
</template>
