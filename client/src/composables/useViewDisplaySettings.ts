import { ref, watch, type Ref } from 'vue'
import { storage } from '@/services/storage'
import { useDisplaySettings } from '@/composables/useDisplaySettings'
import { SHARED_VIEW_SCOPE, type ViewScopeId } from '@/lib/view-scope'

type ViewType = 'library' | 'smartScope' | 'collection' | 'series' | 'genre' | 'tag' | 'statistics'

// Every card is portrait now, so one size per view. The key keeps its old `portrait` suffix so sizes
// the user already set stay; the old square sizes and the unsuffixed keys from before shapes are not read.
function coverSizeKey(type: ViewType, id: ViewScopeId) {
  return `bookorbit:coverSize:${type}:${id}:portrait`
}

function gridGapKey(type: ViewType, id: ViewScopeId) {
  return `bookorbit:gridGap:${type}:${id}:portrait`
}

/** An id to remember the view's own sizes under; null leaves the view on the global sizes. */
function rememberedId(id: ViewScopeId | null): ViewScopeId | null {
  return id === SHARED_VIEW_SCOPE || (id !== null && Number.isFinite(id)) ? id : null
}

export function useViewDisplaySettings(viewType: ViewType, viewId: Readonly<Ref<ViewScopeId | null>>) {
  const { portraitCoverSize, coverSizeScope, portraitGridGap } = useDisplaySettings()

  const coverSize = ref(portraitCoverSize.value)
  const gridGap = ref(portraitGridGap.value)

  function loadForView() {
    const id = rememberedId(viewId.value)
    if (id === null || coverSizeScope.value === 'synced') {
      coverSize.value = portraitCoverSize.value
      gridGap.value = portraitGridGap.value
      return
    }
    coverSize.value = storage.get(coverSizeKey(viewType, id), portraitCoverSize.value)
    gridGap.value = storage.get(gridGapKey(viewType, id), portraitGridGap.value)
  }

  watch([viewId, coverSizeScope, portraitCoverSize, portraitGridGap], loadForView, { immediate: true })

  watch(coverSize, (v) => {
    if (!Number.isFinite(v) || v <= 0) return
    if (coverSizeScope.value === 'synced') {
      portraitCoverSize.value = v
      return
    }
    const id = rememberedId(viewId.value)
    if (id !== null) storage.set(coverSizeKey(viewType, id), v)
  })

  watch(gridGap, (v) => {
    if (!Number.isFinite(v) || v <= 0) return
    if (coverSizeScope.value === 'synced') {
      portraitGridGap.value = v
      return
    }
    const id = rememberedId(viewId.value)
    if (id !== null) storage.set(gridGapKey(viewType, id), v)
  })

  return { coverSize, gridGap }
}
