<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Ban, ImagePlus, Loader2 } from '@lucide/vue'
import type { Wallpaper } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useWallpaperUpload } from '@/composables/useWallpaperUpload'
import { BUILT_IN_WALLPAPERS, PICTURE_WALLPAPERS, customWallpaperUrl, pictureWallpaperUrl, wallpaperLabelKey } from '@/lib/glass-settings'
import { useThemeStore } from '@/stores/theme'

const props = withDefaults(defineProps<{ touch?: boolean }>(), { touch: false })

const { t } = useI18n()
const themeStore = useThemeStore()
const { busy, error, upload, remove, discoverStoredWallpaper } = useWallpaperUpload()

const fileInput = ref<HTMLInputElement | null>(null)
const dragging = ref(false)

const hasCustom = computed(() => themeStore.wallpaperVersion > 0 && themeStore.wallpaperOwner > 0)
const customImage = computed(() =>
  hasCustom.value ? `url("${customWallpaperUrl(themeStore.wallpaperOwner, themeStore.wallpaperVersion)}")` : 'none',
)
const errorLabel = computed(() => (error.value ? t(`settings.appearance.theme.glass.upload.${error.value}`) : ''))

type Tile = { id: Wallpaper; image: string }

const groups = computed<{ key: string; label: string | null; columns: string; tiles: Tile[] }[]>(() => [
  {
    key: 'gradients',
    label: null,
    columns: 'grid-cols-4',
    tiles: [{ id: 'none', image: 'none' }, ...BUILT_IN_WALLPAPERS.map((id) => ({ id, image: `var(--wallpaper-${id})` }))],
  },
  {
    key: 'pictures',
    label: t('settings.appearance.theme.glass.pictures'),
    columns: 'grid-cols-3',
    tiles: [
      ...PICTURE_WALLPAPERS.map((id) => ({ id, image: `url("${pictureWallpaperUrl(id, 'thumb')}")` })),
      ...(hasCustom.value ? [{ id: 'custom' as const, image: customImage.value }] : []),
    ],
  },
])

function chooseFile() {
  fileInput.value?.click()
}

async function handleFile(file: File | undefined) {
  if (file) await upload(file)
}

function handleInputChange(event: Event) {
  const input = event.target as HTMLInputElement
  void handleFile(input.files?.[0]).finally(() => {
    input.value = ''
  })
}

function handleDrop(event: DragEvent) {
  dragging.value = false
  void handleFile(event.dataTransfer?.files?.[0])
}

onMounted(() => {
  void discoverStoredWallpaper()
})
</script>

<template>
  <div class="space-y-2">
    <div v-for="group in groups" :key="group.key" class="space-y-1.5" :data-wallpaper-group="group.key">
      <p v-if="group.label" class="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{{ group.label }}</p>
      <div class="grid gap-2" :class="group.columns">
      <Tooltip v-for="tile in group.tiles" :key="tile.id">
        <TooltipTrigger as-child>
          <button
            type="button"
            class="cursor-pointer rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            :aria-label="t(wallpaperLabelKey(tile.id))"
            :aria-pressed="themeStore.wallpaper === tile.id"
            :data-wallpaper-tile="tile.id"
            @click="themeStore.setWallpaper(tile.id)"
          >
            <span
              class="wallpaper-tile flex w-full items-center justify-center overflow-hidden ring-2 transition-all"
              :class="[
                props.touch ? 'h-12 rounded-md' : 'h-9 rounded-xs',
                themeStore.wallpaper === tile.id ? 'ring-primary' : 'ring-border hover:ring-muted-foreground/40',
              ]"
              :style="{ backgroundImage: tile.image }"
            >
              <Ban v-if="tile.id === 'none'" :size="14" class="text-muted-foreground" aria-hidden="true" />
            </span>
          </button>
        </TooltipTrigger>
        <TooltipContent>{{ t(wallpaperLabelKey(tile.id)) }}</TooltipContent>
      </Tooltip>
      </div>
    </div>

    <div
      class="flex items-center gap-2 rounded-md border border-dashed p-2 transition-colors"
      :class="dragging ? 'border-primary bg-primary/8' : 'border-border'"
      data-wallpaper-drop
      @dragover.prevent="dragging = true"
      @dragleave="dragging = false"
      @drop.prevent="handleDrop"
    >
      <Loader2 v-if="busy" :size="16" class="shrink-0 animate-spin text-muted-foreground" aria-hidden="true" />
      <ImagePlus v-else :size="16" class="shrink-0 text-muted-foreground" aria-hidden="true" />
      <p class="min-w-0 flex-1 text-[12px] leading-snug text-muted-foreground">
        {{ busy ? t('settings.appearance.theme.glass.upload.uploading') : t('settings.appearance.theme.glass.upload.drop') }}
      </p>
      <Button type="button" variant="outline" size="sm" class="shrink-0" :disabled="busy" @click="chooseFile">
        {{ hasCustom ? t('settings.appearance.theme.glass.upload.replace') : t('settings.appearance.theme.glass.upload.choose') }}
      </Button>
      <Button v-if="hasCustom" type="button" variant="ghost" size="sm" class="shrink-0" :disabled="busy" @click="remove">
        {{ t('settings.appearance.theme.glass.upload.remove') }}
      </Button>
      <input ref="fileInput" type="file" accept="image/jpeg,image/png,image/webp,image/avif,image/gif" class="sr-only" tabindex="-1" @change="handleInputChange" />
    </div>
    <p v-if="errorLabel" class="text-[12px] text-destructive" role="alert">{{ errorLabel }}</p>
    <p v-else class="text-[11px] text-muted-foreground">{{ t('settings.appearance.theme.glass.upload.hint') }}</p>
  </div>
</template>
