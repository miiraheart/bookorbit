import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import type { JobListItem } from '@bookorbit/types'

import JobDetailLine from './JobDetailLine.vue'

enableAutoUnmount(afterEach)

function item(overrides: Partial<JobListItem> = {}): JobListItem {
  return {
    id: 'story-guide:1',
    type: 'story-guide',
    kind: 'build',
    shape: 'job',
    status: 'failed',
    reason: 'error',
    phase: null,
    done: 0,
    total: null,
    percent: null,
    position: null,
    subject: { label: 'The Hound of the Baskervilles', byline: 'Arthur Conan Doyle', url: '/book/7', image: null },
    requester: { id: 4, name: 'Sam Whitfield' },
    cost: null,
    createdAt: new Date().toISOString(),
    startedAt: null,
    pausedAt: null,
    finishedAt: null,
    actions: ['retry'],
    actionNote: null,
    extra: null,
    ...overrides,
  }
}

function mountLine(overrides: Partial<JobListItem> = {}) {
  return mount(JobDetailLine, { props: { item: item(overrides), compact: false, showCost: false }, attachTo: document.body })
}

describe('JobDetailLine', () => {
  it('shows what a build spent against what it was estimated to cost', () => {
    const line = (overrides: Partial<JobListItem>) =>
      mount(JobDetailLine, { props: { item: item(overrides), compact: false, showCost: true }, attachTo: document.body })
    expect(line({ status: 'paused', reason: 'over-estimate', cost: 2.45, extra: { estimate: 0.73 } }).text()).toContain('$2.45 of $0.73 estimated')
    expect(line({ status: 'running', cost: 0.2, extra: null }).text()).toContain('$0.20')
    expect(line({ status: 'running', cost: 0.2, extra: null }).text()).not.toContain('estimated')
  })

  it("opens the provider's own words from a failed AI job", async () => {
    const wrapper = mountLine({ extra: { providerMessage: 'Rate limit exceeded: 10 requests per minute' } })
    expect(wrapper.get('[data-testid="job-detail-text"]').text()).toBe('The AI provider refused a request.')

    const trigger = wrapper.get('[data-testid="job-provider-message"]')
    expect(trigger.attributes('aria-label')).toBe('What the AI provider said about The Hound of the Baskervilles')
    await trigger.trigger('click')
    await flushPromises()

    const content = document.body.querySelector('[data-testid="job-provider-message-content"]')
    expect(content?.textContent).toContain('The provider said')
    expect(content?.textContent).toContain('Rate limit exceeded: 10 requests per minute')
  })

  it('offers nothing more without the words, or once the job is no longer failed', () => {
    expect(mountLine().find('[data-testid="job-provider-message"]').exists()).toBe(false)
    expect(
      mountLine({ status: 'queued', position: 1, extra: { providerMessage: 'x' } })
        .find('[data-testid="job-provider-message"]')
        .exists(),
    ).toBe(false)
  })
})
