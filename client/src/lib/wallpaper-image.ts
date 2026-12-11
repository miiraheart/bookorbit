import { customWallpaperUrl } from './glass-settings'

const CUSTOM_IMAGE_VAR = '--wallpaper-custom-image'

let fetched: { key: string; url: string } | null = null
let latest = 0

function cssUrl(url: string): string {
  return `url("${url}")`
}

function loads(src: string): Promise<boolean> {
  return new Promise((resolve) => {
    const image = new Image()
    image.onload = () => resolve(true)
    image.onerror = () => resolve(false)
    image.src = src
  })
}

async function fetchAsObjectUrl(src: string): Promise<string | null> {
  const { api } = await import('@/lib/api')
  const response = await api(src).catch(() => null)
  if (!response?.ok) return null
  const blob = await response.blob().catch(() => null)
  return blob ? URL.createObjectURL(blob) : null
}

export function clearCustomWallpaper(root: HTMLElement): void {
  latest++
  root.style.removeProperty(CUSTOM_IMAGE_VAR)
}

/**
 * Paints the uploaded wallpaper through the same versioned URL theme-init painted, which the browser
 * fetches with the session cookie. When that cookie had expired the picture fails silently in CSS, so
 * once the app shell shows it (`confirm`) a failed load is fetched again through the API, which
 * renews the session, and painted from memory.
 */
export async function showCustomWallpaper(root: HTMLElement, owner: number, version: number, confirm: boolean): Promise<void> {
  const request = ++latest
  const key = `${owner}:${version}`
  if (fetched?.key === key) {
    root.style.setProperty(CUSTOM_IMAGE_VAR, cssUrl(fetched.url))
    return
  }

  const direct = customWallpaperUrl(owner, version)
  root.style.setProperty(CUSTOM_IMAGE_VAR, cssUrl(direct))
  if (!confirm || typeof Image === 'undefined' || (await loads(direct))) return

  const objectUrl = await fetchAsObjectUrl(direct)
  if (!objectUrl) return
  if (request !== latest) {
    URL.revokeObjectURL(objectUrl)
    return
  }
  if (fetched) URL.revokeObjectURL(fetched.url)
  fetched = { key, url: objectUrl }
  root.style.setProperty(CUSTOM_IMAGE_VAR, cssUrl(objectUrl))
}
