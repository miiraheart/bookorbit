import type { CardInfoMode, GridCardLabelField } from '@bookorbit/types'

/** The room a grid keeps under each cover for its title and second line, in pixels. */
export function gridLabelAreaHeight(mode: CardInfoMode, secondary: GridCardLabelField): number {
  if (mode !== 'below-cover') return 0
  return secondary === 'hidden' ? 24 : 40
}
