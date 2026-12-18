import { computed } from 'vue'
import { useDisplaySettings } from '@/composables/useDisplaySettings'
import { bookGridColumns } from '../lib/book-grid'

/** A plain CSS grid of book cards, sized by the cover size and gap settings like the library grid. */
export function useBookGridStyle() {
  const { portraitCoverSize, portraitGridGap } = useDisplaySettings()
  return computed(() => ({ gap: `${portraitGridGap.value}px`, gridTemplateColumns: bookGridColumns(portraitCoverSize.value) }))
}
