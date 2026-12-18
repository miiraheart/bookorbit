import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import JobAiBadge from './JobAiBadge.vue'

describe('JobAiBadge', () => {
  it('says which models a language model job uses', () => {
    const badge = mount(JobAiBadge, { props: { use: { model: 'language', names: ['gemma3:4b', 'qwen3:8b'] } } })
    expect(badge.text()).toContain('AI')
    expect(badge.attributes('title')).toBe('Uses a language model: gemma3:4b, qwen3:8b')
  })

  it('says a read-along uses speech recognition on this server', () => {
    const badge = mount(JobAiBadge, { props: { use: { model: 'speech', names: [] } } })
    expect(badge.attributes('title')).toBe('Uses a speech recognition model on this server')
  })
})
