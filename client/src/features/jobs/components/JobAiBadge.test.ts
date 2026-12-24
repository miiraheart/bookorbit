import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import fr from '@/locales/fr.json'
import JobAiBadge from './JobAiBadge.vue'

describe('JobAiBadge', () => {
  it('says which models a language model job uses', () => {
    const badge = mount(JobAiBadge, { props: { use: { model: 'language', names: ['gemma3:4b', 'qwen3:8b'] } } })
    expect(badge.text()).toContain('AI')
    expect(badge.attributes('title')).toBe('Uses a language model: gemma3:4b, qwen3:8b')
  })

  it('says a read-along uses the speech model, in the words the read-aloud screens use', () => {
    const badge = mount(JobAiBadge, { props: { use: { model: 'speech', names: [] } } })
    expect(badge.attributes('title')).toBe('Uses the speech model')
  })

  it('keeps the French colon on a no-break space, like the rest of the French catalog', () => {
    expect(fr.jobsArea.ai.languageNamed).toBe('Utilise un modèle de langage\u00a0: {names}')
    expect(fr.jobsArea.ai.speech).toBe('Utilise le modèle vocal')
  })
})
