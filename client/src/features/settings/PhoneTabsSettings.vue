<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ArrowDown, ArrowUp, RotateCcw } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'
import { usePhoneTabs } from '@/composables/usePhoneTabs'

/** The phone's bottom bar: on or off, and which four places it holds, in what order. */
const { t } = useI18n()
const { enabled, tabs, catalogue, setEnabled, setTabs, resetTabs } = usePhoneTabs()

const ids = computed(() => tabs.value.map((tab) => tab.id))

/** A slot offers its own place and every place not already a tab. */
function choicesFor(id: string) {
  return catalogue.value.filter((tab) => tab.id === id || !ids.value.includes(tab.id))
}

function handleEnabled(value: boolean) {
  setEnabled(value)
}

const list = ref<HTMLOListElement | null>(null)

/** The row moved or swapped under her finger: keep focus on it, on the other arrow once this one is spent. */
async function keepFocus(id: string, control: 'up' | 'down' | 'select') {
  await nextTick()
  const row = list.value?.querySelector(`[data-phone-tab-row="${id}"]`)
  if (control === 'select') {
    row?.querySelector('select')?.focus()
    return
  }
  const same = row?.querySelector<HTMLButtonElement>(`[data-move="${control}"]`)
  const other = row?.querySelector<HTMLButtonElement>(`[data-move="${control === 'up' ? 'down' : 'up'}"]`)
  ;(same && !same.disabled ? same : other)?.focus()
}

function move(index: number, by: -1 | 1) {
  const next = [...ids.value]
  const target = index + by
  if (target < 0 || target >= next.length) return
  const id = next[index]!
  ;[next[index], next[target]] = [next[target]!, id]
  setTabs(next)
  void keepFocus(id, by === -1 ? 'up' : 'down')
}

function replace(index: number, event: Event) {
  const next = [...ids.value]
  const id = (event.target as HTMLSelectElement).value
  next[index] = id
  setTabs(next)
  void keepFocus(id, 'select')
}

function handleReset() {
  resetTabs()
}

const iconButtonClass =
  'flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40 disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
</script>

<template>
  <div>
    <p class="settings-group-label">{{ t('settings.appearance.layout.phoneTabs.title') }}</p>
    <div class="settings-card">
      <div class="settings-row">
        <div>
          <p class="settings-label">{{ t('settings.appearance.layout.phoneTabs.enable.label') }}</p>
          <p class="settings-hint">{{ t('settings.appearance.layout.phoneTabs.enable.hint') }}</p>
        </div>
        <ToggleSwitch
          :model-value="enabled"
          :aria-label="t('settings.appearance.layout.phoneTabs.enable.label')"
          @update:model-value="handleEnabled"
        />
      </div>

      <div v-if="enabled" class="settings-row flex-col items-stretch gap-2">
        <div>
          <p class="settings-label">{{ t('settings.appearance.layout.phoneTabs.tabs.label') }}</p>
          <p class="settings-hint">{{ t('settings.appearance.layout.phoneTabs.tabs.hint') }}</p>
        </div>
        <ol ref="list" class="space-y-1.5">
          <li v-for="(tab, index) in tabs" :key="tab.id" class="flex items-center gap-2" :data-phone-tab-row="tab.id">
            <component :is="tab.icon" :size="16" class="shrink-0 text-muted-foreground" aria-hidden="true" />
            <select
              class="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              :aria-label="t('settings.appearance.layout.phoneTabs.tabs.slot', { n: index + 1 })"
              :value="tab.id"
              @change="replace(index, $event)"
            >
              <option v-for="choice in choicesFor(tab.id)" :key="choice.id" :value="choice.id">{{ choice.label }}</option>
            </select>
            <button
              type="button"
              data-move="up"
              :class="iconButtonClass"
              :disabled="index === 0"
              :aria-label="t('settings.appearance.layout.phoneTabs.tabs.moveUp', { name: tab.label })"
              @click="move(index, -1)"
            >
              <ArrowUp :size="15" aria-hidden="true" />
            </button>
            <button
              type="button"
              data-move="down"
              :class="iconButtonClass"
              :disabled="index === tabs.length - 1"
              :aria-label="t('settings.appearance.layout.phoneTabs.tabs.moveDown', { name: tab.label })"
              @click="move(index, 1)"
            >
              <ArrowDown :size="15" aria-hidden="true" />
            </button>
          </li>
        </ol>
        <Button type="button" variant="outline" size="sm" class="self-start" data-phone-tabs-reset @click="handleReset">
          <RotateCcw :size="14" aria-hidden="true" />
          {{ t('settings.appearance.layout.phoneTabs.tabs.reset') }}
        </Button>
      </div>
    </div>
  </div>
</template>
