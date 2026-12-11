<script setup lang="ts">
import PlaylistIcon from '@/features/playlists/components/PlaylistIcon.vue'
import PlaylistSessionHint from '@/features/playlists/components/PlaylistSessionHint.vue'
import { useAddToPlaylist } from '@/features/playlists/composables/useAddToPlaylist'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  ArrowLeft,
  BookOpen,
  BookText,
  Bookmark,
  BookmarkCheck,
  CircleHelp,
  Clock3,
  Columns3,
  FileText,
  Headphones,
  Maximize,
  Minimize,
  Pin,
  PinOff,
  Search,
  Settings,
} from '@lucide/vue'
import { useMediaQuery } from '@vueuse/core'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import ReaderSettingsSheet from '@/features/reader/shared/components/ReaderSettingsSheet.vue'
import { useFullscreen } from '../../shared/composables/useFullscreen'
import { usePlaylistText } from '@/features/playlists/i18n'

const { openPicker: openPlaylistPicker } = useAddToPlaylist()
const { t } = useI18n()
const pt = usePlaylistText()

const props = defineProps<{
  chapterTitle: string
  isBookmarked: boolean
  settingsOpen: boolean
  footerMode: 0 | 1 | 2
  peekMode?: boolean
  isTtsActive?: boolean
  isTtsAvailable?: boolean
  isMediaOverlay?: boolean
  isPinned?: boolean
  showTapZones?: boolean
  /** Offers "Add to playlist" for this book when set. */
  bookId?: number
}>()

const emit = defineEmits<{
  back: []
  toggleSidebar: []
  toggleSearch: []
  toggleBookmark: []
  'update:settingsOpen': [open: boolean]
  toggleFullscreen: []
  toggleHelp: []
  cycleFooterMode: []
  startReading: []
  startTts: []
  togglePin: []
  toggleTapZones: []
}>()

const { isFullscreen } = useFullscreen()

// The settings surface is one panel in two containers: an anchored popover where there
// is room beside the text, a bottom sheet where the thumb is and the page must stay visible.
const isCompact = useMediaQuery('(max-width: 639px)')

const ttsTooltip = computed(() => {
  if (props.isTtsActive) return props.isMediaOverlay ? t('reader.header.narrationPlaying') : t('reader.header.ttsPlaying')
  return props.isMediaOverlay ? t('reader.header.listenWithNarrationShort') : t('reader.header.listen')
})

function onSettingsOpenChange(open: boolean) {
  emit('update:settingsOpen', open)
}

/** Mirrors PopoverTrigger on the wide path, so the icon means the same thing in both containers. */
function toggleSettings() {
  emit('update:settingsOpen', !props.settingsOpen)
}

function togglePin() {
  emit('togglePin')
}

function getFooterModeIcon(mode: 0 | 1 | 2) {
  if (mode === 0) return FileText
  if (mode === 1) return Clock3
  return BookText
}

function getFooterModeTooltip(mode: 0 | 1 | 2): string {
  if (mode === 0) return t('reader.header.footerMode.pageProgress')
  if (mode === 1) return t('reader.header.footerMode.sessionTimeLeft')
  return t('reader.header.footerMode.chapterTimeLeft')
}
</script>

<template>
  <header
    class="z-50 flex h-10 shrink-0 items-center gap-1 border-b border-border bg-background/90 px-2 backdrop-blur-md sm:h-11 sm:px-3"
    :class="props.isPinned ? 'relative' : 'absolute inset-x-0 top-0'"
  >
    <!-- Left button group -->
    <div class="flex items-center gap-1 shrink-0">
      <Tooltip>
        <TooltipTrigger as-child>
          <button class="viewer-btn" :aria-label="t('reader.header.goBack')" @click="emit('back')">
            <ArrowLeft :size="18" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{{ t('reader.header.goBack') }}</TooltipContent>
      </Tooltip>

      <div class="viewer-sep" />

      <Tooltip>
        <TooltipTrigger as-child>
          <button class="viewer-btn" :aria-label="t('reader.header.tableOfContents')" @click="emit('toggleSidebar')">
            <BookOpen :size="18" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{{ t('reader.header.tableOfContents') }}</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger as-child>
          <button
            class="viewer-btn"
            :class="isBookmarked ? '!text-primary' : ''"
            :aria-label="t('reader.header.toggleBookmark')"
            :aria-pressed="isBookmarked"
            @click="emit('toggleBookmark')"
          >
            <BookmarkCheck v-if="isBookmarked" :size="18" />
            <Bookmark v-else :size="18" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{{ t('reader.header.toggleBookmark') }}</TooltipContent>
      </Tooltip>
    </div>

    <div class="hidden min-w-0 flex-1 text-center sm:block">
      <p class="truncate font-serif text-sm font-medium text-muted-foreground">{{ chapterTitle }}</p>
      <PlaylistSessionHint v-if="props.bookId !== undefined && !props.peekMode" :book-id="props.bookId" class="text-muted-foreground" />
    </div>

    <!-- Right button group -->
    <div class="ms-auto flex shrink-0 items-center gap-1">
      <div v-if="props.peekMode" class="flex h-7 items-center gap-1 rounded-md border border-primary/30 bg-primary/10 px-1.5 text-primary">
        <span class="hidden text-[11px] font-medium sm:inline">{{ t('reader.peek.badge') }}</span>
        <button
          class="h-5 rounded-sm bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground transition-colors hover:bg-primary/90 sm:h-6 sm:px-2 sm:text-[11px]"
          @click="emit('startReading')"
        >
          {{ t('reader.peek.startReading') }}
        </button>
      </div>

      <Tooltip v-if="props.isTtsAvailable !== false">
        <TooltipTrigger as-child>
          <button
            class="viewer-btn"
            :class="props.isTtsActive ? '!text-primary' : ''"
            :aria-label="props.isMediaOverlay ? t('reader.header.listenWithNarration') : t('reader.header.listenWithTts')"
            @click="emit('startTts')"
          >
            <Headphones :size="18" :class="{ 'animate-pulse motion-reduce:animate-none': props.isTtsActive }" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{{ ttsTooltip }}</TooltipContent>
      </Tooltip>

      <Tooltip v-if="props.bookId !== undefined && !props.peekMode">
        <TooltipTrigger as-child>
          <button class="viewer-btn" :aria-label="pt('addTo')" data-testid="reader-add-to-playlist" @click="openPlaylistPicker([props.bookId])">
            <PlaylistIcon :size="18" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{{ pt('addTo') }}</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger as-child>
          <button class="viewer-btn" :aria-label="t('common.search')" @click="emit('toggleSearch')">
            <Search :size="18" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{{ t('common.search') }}</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger as-child>
          <button class="viewer-btn hidden sm:flex" :aria-label="t('reader.header.cycleFooterMode')" @click="emit('cycleFooterMode')">
            <component :is="getFooterModeIcon(props.footerMode)" :size="16" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{{ getFooterModeTooltip(props.footerMode) }}</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger as-child>
          <button class="viewer-btn hidden sm:flex" :aria-label="t('reader.shortcuts.title')" @click="emit('toggleHelp')">
            <CircleHelp :size="18" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{{ t('reader.header.keyboardShortcutsHint') }}</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger as-child>
          <button
            class="viewer-btn"
            :aria-label="isFullscreen ? t('reader.header.exitFullscreen') : t('reader.header.enterFullscreen')"
            @click="emit('toggleFullscreen')"
          >
            <Minimize v-if="isFullscreen" :size="18" />
            <Maximize v-else :size="18" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{{ isFullscreen ? t('reader.header.exitFullscreen') : t('reader.header.enterFullscreen') }}</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger as-child>
          <button
            class="viewer-btn hidden sm:flex"
            :class="props.showTapZones ? '!bg-muted !text-primary' : ''"
            :aria-label="t('reader.header.toggleTapZones')"
            :aria-pressed="props.showTapZones"
            @click="emit('toggleTapZones')"
          >
            <Columns3 :size="18" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{{ t('reader.header.showTapZones') }}</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger as-child>
          <button
            class="viewer-btn hidden sm:flex"
            :class="props.isPinned ? '!bg-muted !text-primary' : ''"
            :aria-label="t(props.isPinned ? 'reader.header.unpinToolbar' : 'reader.header.pinToolbar')"
            @click="togglePin"
          >
            <PinOff v-if="props.isPinned" :size="18" />
            <Pin v-else :size="18" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{{ t(props.isPinned ? 'reader.header.unpinToolbar' : 'reader.header.pinToolbar') }}</TooltipContent>
      </Tooltip>

      <template v-if="isCompact">
        <button
          class="viewer-btn"
          :class="props.settingsOpen ? '!bg-muted !text-foreground' : ''"
          :title="t('reader.settings.title')"
          :aria-label="t('reader.settings.ariaLabel')"
          @click="toggleSettings"
        >
          <Settings :size="18" />
        </button>
        <ReaderSettingsSheet :open="props.settingsOpen" @update:open="onSettingsOpenChange">
          <slot name="settingsPanel" />
        </ReaderSettingsSheet>
      </template>

      <Popover v-else :open="props.settingsOpen" @update:open="onSettingsOpenChange">
        <PopoverTrigger as-child>
          <button
            class="viewer-btn"
            :class="props.settingsOpen ? '!bg-muted !text-foreground' : ''"
            :title="t('reader.settings.title')"
            :aria-label="t('reader.settings.ariaLabel')"
          >
            <Settings :size="18" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          side="bottom"
          :side-offset="10"
          class="flex max-h-[min(80vh,40rem)] w-[21rem] max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-xl border-border bg-card p-0 shadow-2xl"
        >
          <slot name="settingsPanel" />
        </PopoverContent>
      </Popover>
    </div>
  </header>
</template>
