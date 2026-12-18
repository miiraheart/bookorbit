import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import type { CompanionCut, CompanionJump } from '@bookorbit/types'
import CompanionPositionBar from './CompanionPositionBar.vue'

const sections = [{ s: 3, title: 'The Road North' }, { s: 4, title: 'A Fire at Night' }, { s: 5 }, { s: 6 }]

function mountBar(cut: CompanionCut, pendingJump: CompanionJump | null = null) {
  return mount(CompanionPositionBar, {
    props: { cut, pendingJump, sections, saving: false },
    global: { stubs: { CompanionPositionSheet: true } },
  })
}

describe('CompanionPositionBar', () => {
  it('names the last finished chapter and says it comes from her reader', () => {
    const wrapper = mountBar({ kind: 'section', s: 4, reason: 'reader-position' })
    expect(wrapper.get('[data-testid="companion-position-label"]').text()).toBe('Finished A Fire at Night')
    expect(wrapper.get('[data-testid="companion-position-reason"]').text()).toContain('where your reader last saved')
  })

  it('says she is still in the first chapter', () => {
    expect(mountBar({ kind: 'none', reason: 'reader-position' }).get('[data-testid="companion-position-label"]').text()).toBe(
      'Still in the first chapter',
    )
  })

  it('asks about a jump by its number and answers it either way', async () => {
    const wrapper = mountBar({ kind: 'section', s: 3, reason: 'reader-position' }, { s: 6, number: 4 })
    expect(wrapper.get('[data-testid="companion-position-jump"]').text()).toContain('chapter 4')
    await wrapper.get('[data-testid="companion-jump-yes"]').trigger('click')
    await wrapper.get('[data-testid="companion-jump-no"]').trigger('click')
    expect(wrapper.emitted('set')).toEqual([[{ mode: 'accept-jump', s: 6 }], [{ mode: 'refuse-jump', s: 6 }]])
  })

  it('numbers an untitled section by its place in the book', () => {
    expect(mountBar({ kind: 'section', s: 6, reason: 'set-by-you' }).get('[data-testid="companion-position-label"]').text()).toBe(
      'Finished section 4',
    )
  })
})
