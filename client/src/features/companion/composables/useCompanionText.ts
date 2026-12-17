import { useI18n } from 'vue-i18n'
import type { CompanionCut, CompanionSection, CompanionTie } from '@bookorbit/types'
import { COMPANION_MESSAGE_ROOT, hasTieWording, installCompanionMessages } from '../i18n'

installCompanionMessages()

/** Constellations wording, from the feature's own catalog. */
export function useCompanionText() {
  const { t } = useI18n()

  function ct(key: string, params: Record<string, unknown> = {}): string {
    return t(`${COMPANION_MESSAGE_ROOT}.${key}`, params)
  }

  /** A section's title when it is inside her place, else its number. */
  function sectionName(sections: readonly CompanionSection[], s: number): string {
    return sections.find((section) => section.s === s)?.title || ct('position.untitled', { number: s })
  }

  function positionLabel(cut: CompanionCut, sections: readonly CompanionSection[]): string {
    if (cut.kind === 'whole') return ct('position.whole')
    if (cut.kind === 'none') return ct('position.notSet')
    const title = sections.find((section) => section.s === cut.s)?.title
    return title ? ct('position.section', { title }) : ct('position.sectionNumber', { number: cut.s })
  }

  function tieLabel(tie: CompanionTie): string {
    if (hasTieWording(tie.type)) return ct(`ties.${tie.type}.${tie.direction}`)
    return tie.direction === 'out' ? tie.label : ct('ties.unknownIn', { label: tie.label })
  }

  return { ct, sectionName, positionLabel, tieLabel }
}
