<script setup lang="ts">
import { computed } from 'vue'
import { toast } from 'vue-sonner'
import { BookOpen, CalendarClock, Copy, Download, Ellipsis, ListOrdered, Pencil, Play, Snowflake, Sparkles, Trash2 } from '@lucide/vue'
import { PLAYLIST_EXPORT_FORMATS, type PlaylistDetail, type PlaylistExportFormat, type PlaylistItemView } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { formatDate } from '@/i18n/formatters'
import { triggerBlobDownload } from '@/lib/download'
import PlaylistCover from './PlaylistCover.vue'
import { localToday, planPace, splitLength } from '../lib/playlist-plan'
import { playlistsApi } from '../lib/playlists-api'
import { usePlaylistText } from '../i18n'

const props = defineProps<{ playlist: PlaylistDetail; items: PlaylistItemView[]; nextTitle: string | null }>()
const emit = defineEmits<{ playAll: []; continue: []; edit: []; duplicate: []; freeze: []; delete: [] }>()

const pt = usePlaylistText()

const finished = computed(() => props.items.filter((item) => item.finished).length)
const percent = computed(() => (props.items.length ? Math.round((finished.value / props.items.length) * 100) : 0))
const length = computed(() => splitLength(props.playlist.totalSeconds))
const hasAudio = computed(() => props.items.some((item) => item.hasAudio && !item.finished))
const pace = computed(() => planPace(props.items, props.playlist.targetDate, localToday()))
const target = computed(() => (props.playlist.targetDate ? formatDate(new Date(`${props.playlist.targetDate}T00:00:00`), { day: 'numeric', month: 'long', year: 'numeric' }) : ''))

async function download(format: PlaylistExportFormat) {
  try {
    const file = await playlistsApi.exportFile(props.playlist.id, format)
    triggerBlobDownload(file.blob, file.filename)
  } catch {
    toast.error(pt('detail.exportFailed'))
  }
}
</script>

<template>
  <header class="flex flex-col gap-5 rounded-xl border border-border bg-card/70 p-4 backdrop-blur-md sm:flex-row sm:p-5" data-testid="playlist-header">
    <PlaylistCover :playlist="playlist" class="w-40 self-center sm:w-48 sm:self-start" />
    <div class="flex min-w-0 flex-1 flex-col gap-3">
      <div>
        <p class="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">
          <Sparkles v-if="playlist.kind === 'smart'" class="size-3.5" />
          <ListOrdered v-else-if="playlist.kind === 'queue'" class="size-3.5 text-primary" />
          {{ playlist.kind === 'smart' ? pt('smartBadge') : playlist.kind === 'queue' ? pt('queueBadge') : pt('kindManual') }}
        </p>
        <h1 class="mt-1 break-words text-2xl font-semibold text-foreground" data-testid="playlist-title">{{ playlist.kind === 'queue' ? pt('upNext.title') : playlist.name }}</h1>
        <p v-if="playlist.kind === 'queue'" class="mt-1 text-sm text-muted-foreground">{{ pt('upNext.pageHint') }}</p>
        <p v-if="playlist.description" class="mt-1 whitespace-pre-line text-sm text-muted-foreground">{{ playlist.description }}</p>
      </div>

      <p class="text-sm text-muted-foreground">
        {{ pt('bookCount', { count: items.length }) }}
        <template v-if="playlist.totalSeconds > 0"> · {{ pt('length', length) }}</template>
        · {{ pt('progress', { done: finished, total: items.length }) }}
      </p>
      <div class="h-1.5 w-full max-w-sm overflow-hidden rounded-full bg-muted" :aria-label="pt('progress', { done: finished, total: items.length })">
        <div class="h-full rounded-full bg-primary transition-all" :style="{ width: `${percent}%` }" />
      </div>

      <p v-if="pace.state !== 'none'" class="flex items-start gap-1.5 text-sm" :class="pace.state === 'overdue' ? 'text-destructive' : 'text-foreground'" data-testid="playlist-plan">
        <CalendarClock class="mt-0.5 size-4 shrink-0" />
        <span v-if="pace.state === 'done'">{{ pt('plan.done', { date: target }) }}</span>
        <span v-else-if="pace.state === 'overdue'">{{ pt('plan.overdue', { count: pace.remaining, days: pace.daysLate }) }}</span>
        <span v-else>
          {{ pt('plan.running', { count: pace.remaining, date: target, days: pace.daysLeft, perWeek: pace.perWeek }) }}
          <template v-if="pace.minutesPerDay !== null"> {{ pt('plan.minutesPerDay', { minutes: pace.minutesPerDay }) }}</template>
        </span>
      </p>

      <div class="mt-auto flex flex-wrap items-center gap-2">
        <Button v-if="hasAudio" data-testid="playlist-play-all" @click="emit('playAll')"><Play class="mr-1 size-4" />{{ pt('detail.playAll') }}</Button>
        <Button v-if="nextTitle" variant="outline" class="max-w-full" data-testid="playlist-continue" @click="emit('continue')">
          <BookOpen class="mr-1 size-4 shrink-0" /><span class="truncate">{{ pt('detail.continue', { title: nextTitle }) }}</span>
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger as-child>
            <Button variant="ghost" size="icon" :aria-label="pt('detail.more')" data-testid="playlist-more"><Ellipsis class="size-4" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem v-if="playlist.kind !== 'queue'" @click="emit('edit')"><Pencil class="mr-2 size-4" />{{ pt('detail.edit') }}</DropdownMenuItem>
            <DropdownMenuItem data-testid="playlist-duplicate" @click="emit('duplicate')"><Copy class="mr-2 size-4" />{{ playlist.kind === 'queue' ? pt('upNext.saveAs') : pt('detail.duplicate') }}</DropdownMenuItem>
            <DropdownMenuItem v-if="playlist.kind === 'smart'" @click="emit('freeze')"><Snowflake class="mr-2 size-4" />{{ pt('smart.freeze') }}</DropdownMenuItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger><Download class="mr-2 size-4" />{{ pt('detail.export') }}</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuItem v-for="format in PLAYLIST_EXPORT_FORMATS" :key="format" @click="download(format)">{{ pt(`exportFormat.${format}`) }}</DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSeparator v-if="playlist.kind !== 'queue'" />
            <DropdownMenuItem v-if="playlist.kind !== 'queue'" class="text-destructive" @click="emit('delete')"><Trash2 class="mr-2 size-4" />{{ pt('detail.delete') }}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  </header>
</template>
