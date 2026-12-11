import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const apiMock = vi.fn<(url: string) => Promise<Response>>()
vi.mock('@/lib/api', () => ({ api: (url: string) => apiMock(url) }))

let imageLoads = true
class FakeImage {
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  set src(_value: string) {
    queueMicrotask(() => (imageLoads ? this.onload?.() : this.onerror?.()))
  }
}

const originalCreate = URL.createObjectURL
const originalRevoke = URL.revokeObjectURL
const root = document.documentElement
const painted = () => root.style.getPropertyValue('--wallpaper-custom-image')

describe('custom wallpaper painting', () => {
  beforeEach(() => {
    vi.resetModules()
    apiMock.mockReset()
    imageLoads = true
    root.removeAttribute('style')
    vi.stubGlobal('Image', FakeImage)
    URL.createObjectURL = vi.fn<(blob: Blob) => string>(() => 'blob:wallpaper')
    URL.revokeObjectURL = vi.fn<(url: string) => void>()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    URL.createObjectURL = originalCreate
    URL.revokeObjectURL = originalRevoke
  })

  it('paints the versioned URL the first paint used and keeps it when it loads', async () => {
    const { showCustomWallpaper } = await import('./wallpaper-image')

    await showCustomWallpaper(root, 3, 7, true)

    expect(painted()).toBe('url("/api/v1/users/3/wallpaper?v=7")')
    expect(apiMock).not.toHaveBeenCalled()
  })

  it('fetches the picture through the API, which renews the session, when the cookie load failed', async () => {
    imageLoads = false
    apiMock.mockResolvedValue(new Response(new Blob(['webp']), { status: 200 }))
    const { showCustomWallpaper } = await import('./wallpaper-image')

    await showCustomWallpaper(root, 3, 7, true)

    expect(apiMock).toHaveBeenCalledWith('/api/v1/users/3/wallpaper?v=7')
    expect(painted()).toBe('url("blob:wallpaper")')

    root.removeAttribute('style')
    await showCustomWallpaper(root, 3, 7, true)
    expect(painted()).toBe('url("blob:wallpaper")')
    expect(apiMock).toHaveBeenCalledTimes(1)

    await showCustomWallpaper(root, 4, 7, true)
    expect(apiMock).toHaveBeenLastCalledWith('/api/v1/users/4/wallpaper?v=7')
    expect(apiMock).toHaveBeenCalledTimes(2)
  })

  it('does not check the picture outside the glass shell, and clears it', async () => {
    imageLoads = false
    const { clearCustomWallpaper, showCustomWallpaper } = await import('./wallpaper-image')

    await showCustomWallpaper(root, 3, 9, false)
    expect(apiMock).not.toHaveBeenCalled()
    expect(painted()).toBe('url("/api/v1/users/3/wallpaper?v=9")')

    clearCustomWallpaper(root)
    expect(painted()).toBe('')
  })
})
