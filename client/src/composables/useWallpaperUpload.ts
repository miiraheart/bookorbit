import { ref } from 'vue'
import { DEFAULT_WALLPAPER } from '@bookorbit/types'
import { useAuth } from '@/features/auth/composables/useAuth'
import { api } from '@/lib/api'
import { wallpaperEndpoint } from '@/lib/glass-settings'
import { useThemeStore } from '@/stores/theme'

export const MAX_WALLPAPER_BYTES = 10 * 1024 * 1024
const UPLOAD_ENDPOINT = '/api/v1/users/me/wallpaper'

export type WallpaperUploadError = 'tooLarge' | 'notImage' | 'failed' | 'removeFailed'

function versionFromEtag(etag: string | null): number {
  const version = Number(etag?.replace(/^W\//, '').replace(/"/g, ''))
  return Number.isSafeInteger(version) && version > 0 ? version : 0
}

export function useWallpaperUpload() {
  const themeStore = useThemeStore()
  const { user } = useAuth()
  const busy = ref(false)
  const error = ref<WallpaperUploadError | null>(null)

  async function discoverStoredWallpaper(): Promise<void> {
    const owner = user.value?.id ?? 0
    if (owner <= 0 || (themeStore.wallpaperVersion > 0 && themeStore.wallpaperOwner === owner)) return
    const response = await api(wallpaperEndpoint(owner)).catch(() => null)
    if (!response?.ok) return
    const version = versionFromEtag(response.headers.get('etag'))
    if (version > 0) themeStore.setWallpaperVersion(version, owner)
  }

  async function upload(file: File): Promise<boolean> {
    error.value = null
    if (!file.type.startsWith('image/') || file.type === 'image/svg+xml') {
      error.value = 'notImage'
      return false
    }
    if (file.size > MAX_WALLPAPER_BYTES) {
      error.value = 'tooLarge'
      return false
    }

    busy.value = true
    try {
      const body = new FormData()
      body.append('file', file)
      const response = await api(UPLOAD_ENDPOINT, { method: 'POST', body })
      const payload = response.ok ? ((await response.json().catch(() => null)) as { version?: unknown } | null) : null
      if (typeof payload?.version !== 'number') {
        error.value = 'failed'
        return false
      }
      themeStore.setWallpaperVersion(payload.version, user.value?.id ?? 0)
      themeStore.setWallpaper('custom')
      return true
    } catch {
      error.value = 'failed'
      return false
    } finally {
      busy.value = false
    }
  }

  async function remove(): Promise<boolean> {
    error.value = null
    busy.value = true
    try {
      const response = await api(UPLOAD_ENDPOINT, { method: 'DELETE' })
      if (!response.ok) {
        error.value = 'removeFailed'
        return false
      }
      themeStore.setWallpaperVersion(0, 0)
      if (themeStore.wallpaper === 'custom') themeStore.setWallpaper(DEFAULT_WALLPAPER)
      return true
    } catch {
      error.value = 'removeFailed'
      return false
    } finally {
      busy.value = false
    }
  }

  return { busy, error, upload, remove, discoverStoredWallpaper }
}
