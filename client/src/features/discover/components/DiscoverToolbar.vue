<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { DiscoverLanguageFilter, DiscoverTab, DiscoverTabKey } from '@bookorbit/types'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'

/** The genre tabs (a scrolling strip that fades out at its edge on a phone, wrapped lines above it) and the All / English / Français switch. */
defineProps<{ tabs: DiscoverTab[]; tab: DiscoverTabKey; lang: DiscoverLanguageFilter }>()

const emit = defineEmits<{ 'update:tab': [key: DiscoverTabKey]; 'update:lang': [lang: DiscoverLanguageFilter] }>()

const LANGUAGES: DiscoverLanguageFilter[] = ['all', 'en', 'fr']
const CHIP = 'flex h-8 shrink-0 items-center rounded-full border px-3 text-sm whitespace-nowrap transition-colors'
const ON = 'border-primary bg-primary text-primary-foreground'
const OFF = 'border-border text-foreground hover:bg-accent'

const { t } = useI18n()
function dt(key: string): string {
  return t(`${DISCOVER_MESSAGE_ROOT}.${key}`)
}
</script>

<template>
  <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
    <nav
      class="min-w-0 overflow-x-auto pb-1 [scrollbar-width:none] max-sm:-ms-(--shell-content-gutter) max-sm:-me-(--shell-gap) max-sm:ps-(--shell-content-gutter) max-sm:pe-(--shell-gap) max-sm:[mask-image:linear-gradient(to_right,#000_calc(100%_-_2rem),transparent)] [&::-webkit-scrollbar]:hidden"
      :aria-label="dt('tabsLabel')"
      data-testid="discover-tabs"
    >
      <ul class="flex w-max gap-2 max-sm:pe-5 sm:w-auto sm:flex-wrap">
        <li v-for="entry in tabs" :key="entry.key">
          <button
            type="button"
            :class="[CHIP, entry.key === tab ? ON : OFF]"
            :aria-pressed="entry.key === tab"
            :data-testid="`discover-tab-${entry.key}`"
            @click="emit('update:tab', entry.key)"
          >
            {{ t(entry.labelKey) }}
          </button>
        </li>
      </ul>
    </nav>
    <div class="flex shrink-0 gap-1 self-start rounded-full border p-0.5 sm:self-auto" role="group" :aria-label="dt('languageLabel')">
      <button
        v-for="entry in LANGUAGES"
        :key="entry"
        type="button"
        class="h-7 rounded-full px-3 text-xs font-medium transition-colors"
        :class="entry === lang ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'"
        :aria-pressed="entry === lang"
        :data-testid="`discover-lang-${entry}`"
        @click="emit('update:lang', entry)"
      >
        {{ dt(`languages.${entry}`) }}
      </button>
    </div>
  </div>
</template>
