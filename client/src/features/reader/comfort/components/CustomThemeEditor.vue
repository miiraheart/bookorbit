<script setup lang="ts">
import { computed, ref } from 'vue'
import { CUSTOM_THEME_NAME_MAX, CUSTOM_THEMES_MAX, isHexColor, type CustomReaderTheme } from '@bookorbit/types'
import { AlertTriangle, Check, Pencil, Plus, Trash2 } from '@lucide/vue'
import { formatNumber } from '@/i18n/formatters'
import { canAddCustomTheme, customThemeName, customThemeToTheme, newCustomThemeId, themeSelection } from '../lib/custom-themes'
import { contrastRatio, meetsTextContrast } from '../lib/contrast'
import { useComfortI18n } from '../i18n'
import { useCustomThemes } from '../composables/useCustomThemes'

/** The account's custom page colours: one list, shared with every other place that shows it. */
const props = defineProps<{ themeName: string }>()
const emit = defineEmits<{
  select: [patch: { themeName: string; isDark?: boolean }]
}>()

const store = useCustomThemes()
const customThemes = computed(() => store.themes.value)
const unsaved = computed(() => store.unsaved.value)

const { ct } = useComfortI18n()

type ColorKey = 'bg' | 'fg' | 'link' | 'highlight'
const COLOR_FIELDS: { key: ColorKey; label: string }[] = [
  { key: 'bg', label: 'customThemes.background' },
  { key: 'fg', label: 'customThemes.text' },
  { key: 'link', label: 'customThemes.link' },
  { key: 'highlight', label: 'customThemes.highlight' },
]

const draft = ref<CustomReaderTheme | null>(null)
const isNew = ref(false)

const ratio = computed(() => (draft.value ? contrastRatio(draft.value.fg, draft.value.bg) : 0))
const readable = computed(() => (draft.value ? meetsTextContrast(draft.value.fg, draft.value.bg) : true))
const ratioLabel = computed(() => formatNumber(ratio.value, { minimumFractionDigits: 1, maximumFractionDigits: 1 }))
const canSave = computed(() => !!draft.value && draft.value.name.trim().length > 0)

function startNew() {
  isNew.value = true
  draft.value = {
    id: newCustomThemeId(customThemes.value),
    name: ct('customThemes.defaultName'),
    bg: '#f6f1e7',
    fg: '#2a2622',
    link: '#1f5f8b',
    highlight: '#ffd54f',
  }
}

function startEdit(theme: CustomReaderTheme) {
  isNew.value = false
  draft.value = { ...theme }
}

function setColor(key: ColorKey, event: Event) {
  const value = (event.target as HTMLInputElement).value.toLowerCase()
  if (draft.value && isHexColor(value)) draft.value = { ...draft.value, [key]: value }
}

function save() {
  const theme = draft.value
  if (!theme || !canSave.value) return
  const cleaned = { ...theme, name: theme.name.trim().slice(0, CUSTOM_THEME_NAME_MAX) }
  if (isNew.value) store.add(cleaned)
  else store.edit(cleaned)
  emit('select', themeSelection(customThemeToTheme(cleaned)))
  draft.value = null
}

function cancel() {
  draft.value = null
}

function remove(theme: CustomReaderTheme) {
  store.remove(theme.id)
  if (props.themeName === customThemeName(theme.id)) emit('select', { themeName: 'default' })
}

function discard(theme: CustomReaderTheme) {
  store.discardUnsaved(theme.id)
}

const iconButtonClass =
  'flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55'
</script>

<template>
  <div class="space-y-2" data-testid="custom-theme-editor">
    <div class="flex items-center justify-between gap-2">
      <p class="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{{ ct('customThemes.title') }}</p>
      <button
        v-if="!draft && canAddCustomTheme(customThemes)"
        type="button"
        class="flex h-8 items-center gap-1.5 rounded-lg border border-border px-2.5 text-xs text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55"
        @click="startNew"
      >
        <Plus :size="14" aria-hidden="true" />
        {{ ct('customThemes.add') }}
      </button>
    </div>
    <p v-if="!canAddCustomTheme(customThemes) && !draft" class="text-xs text-muted-foreground">
      {{ ct('customThemes.limit', { count: CUSTOM_THEMES_MAX }) }}
    </p>

    <ul v-if="unsaved.length && !draft" class="space-y-1">
      <li v-for="theme in unsaved" :key="theme.id" data-unsaved-theme class="flex items-center gap-2">
        <span class="size-5 shrink-0 rounded border border-border" :style="{ background: theme.bg }" aria-hidden="true" />
        <span class="min-w-0 flex-1 text-xs text-muted-foreground">{{
          ct('customThemes.notSaved', { name: theme.name, count: CUSTOM_THEMES_MAX })
        }}</span>
        <button type="button" :class="iconButtonClass" :aria-label="ct('customThemes.remove', { name: theme.name })" @click="discard(theme)">
          <Trash2 :size="15" aria-hidden="true" />
        </button>
      </li>
    </ul>

    <ul v-if="customThemes.length && !draft" class="space-y-1">
      <li v-for="theme in customThemes" :key="theme.id" class="flex items-center gap-2">
        <span class="size-5 shrink-0 rounded border border-border" :style="{ background: theme.bg }" aria-hidden="true" />
        <span class="min-w-0 flex-1 truncate text-[13px] text-foreground">{{ theme.name }}</span>
        <button type="button" :class="iconButtonClass" :aria-label="ct('customThemes.edit', { name: theme.name })" @click="startEdit(theme)">
          <Pencil :size="14" aria-hidden="true" />
        </button>
        <button type="button" :class="iconButtonClass" :aria-label="ct('customThemes.remove', { name: theme.name })" @click="remove(theme)">
          <Trash2 :size="14" aria-hidden="true" />
        </button>
      </li>
    </ul>

    <form v-if="draft" class="space-y-3 rounded-lg border border-border p-3" @submit.prevent="save">
      <label class="block text-[13px] font-medium text-foreground">
        {{ ct('customThemes.name') }}
        <input
          v-model="draft.name"
          type="text"
          :maxlength="CUSTOM_THEME_NAME_MAX"
          class="mt-1 h-9 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55"
        />
      </label>
      <div class="grid grid-cols-2 gap-2">
        <label v-for="field in COLOR_FIELDS" :key="field.key" class="flex items-center gap-2 text-xs text-foreground">
          <input
            type="color"
            class="h-8 w-10 shrink-0 cursor-pointer rounded border border-border bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55"
            :value="draft[field.key]"
            @input="setColor(field.key, $event)"
          />
          <span class="min-w-0">{{ ct(field.label) }}</span>
        </label>
      </div>
      <p class="rounded-md p-3 text-sm leading-relaxed" :style="{ background: draft.bg, color: draft.fg }" data-testid="custom-theme-preview">
        {{ ct('customThemes.preview') }}
        <span :style="{ background: draft.highlight, color: draft.fg }">{{ ct('customThemes.highlight') }}</span>
        <span :style="{ color: draft.link, textDecoration: 'underline' }">{{ ct('customThemes.link') }}</span>
      </p>
      <p
        role="status"
        class="flex items-start gap-1.5 text-xs"
        :class="readable ? 'text-muted-foreground' : 'font-medium text-destructive'"
        :data-contrast="readable ? 'ok' : 'low'"
      >
        <AlertTriangle v-if="!readable" :size="14" class="mt-px shrink-0" aria-hidden="true" />
        <Check v-else :size="14" class="mt-px shrink-0" aria-hidden="true" />
        {{ readable ? ct('customThemes.contrastOk', { ratio: ratioLabel }) : ct('customThemes.contrastLow', { ratio: ratioLabel }) }}
      </p>
      <div class="flex justify-end gap-2">
        <button
          type="button"
          class="h-9 rounded-lg px-3 text-sm text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55"
          @click="cancel"
        >
          {{ ct('customThemes.cancel') }}
        </button>
        <button
          type="submit"
          class="h-9 rounded-lg bg-primary px-3 text-sm text-primary-foreground disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55 focus-visible:ring-offset-2 focus-visible:ring-offset-card"
          :disabled="!canSave"
        >
          {{ ct('customThemes.save') }}
        </button>
      </div>
    </form>
  </div>
</template>
