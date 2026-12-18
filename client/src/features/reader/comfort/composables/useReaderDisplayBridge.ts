import { shallowRef, type ComputedRef, type Ref } from 'vue'
import type { ComfortPresetId, EpubComfortSettings } from '@bookorbit/types'
import type { ReaderState } from '../../epub/composables/useReaderState'

/**
 * What the open EPUB reader lends the read-along mini player, which lives in the app shell and
 * outlives any one reader. The reader registers on mount and withdraws on unmount.
 */
export interface ReaderDisplayController {
  state: ComputedRef<ReaderState>
  comfort: ComputedRef<EpubComfortSettings>
  isFixedLayout: Ref<boolean>
  updateLook: (patch: Partial<ReaderState>) => void
  updateComfort: (patch: Partial<EpubComfortSettings>) => void
  activePresets: ComputedRef<ComfortPresetId[]>
  presetPinnedKeys: ComputedRef<string[]>
  togglePreset: (id: ComfortPresetId) => Promise<void>
  turnOffAids: () => Promise<() => void>
  lineLimitedByPage: ComputedRef<boolean>
  oldPresetImprint: ComputedRef<ComfortPresetId | null>
  dropOldPreset: () => void
}

const controller = shallowRef<ReaderDisplayController | null>(null)

export function useReaderDisplayBridge() {
  function register(next: ReaderDisplayController): () => void {
    controller.value = next
    return () => {
      if (controller.value === next) controller.value = null
    }
  }
  return { controller, register }
}
