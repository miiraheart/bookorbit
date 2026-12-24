import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'
import type { SessionDeletionPreview } from '@bookorbit/types'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import { i18n } from '@/i18n'
import SessionDeleteDialog from '../SessionDeleteDialog.vue'

const PREVIOUS = { sessionId: 1289, endProgress: 63.46, endedAt: '2026-12-22T21:00:00.000Z' }

function mountDialog(preview: SessionDeletionPreview | null, previewFailed = false) {
  const wrapper = mount(SessionDeleteDialog, {
    props: { open: true, busy: false, preview, previewFailed },
    global: {
      stubs: { ConfirmDialog: { name: 'ConfirmDialog', props: ConfirmDialog.props, emits: ['confirm', 'cancel'], template: '<div><slot /></div>' } },
    },
  })
  return { wrapper, confirm: wrapper.findComponent({ name: 'ConfirmDialog' }) }
}

describe('SessionDeleteDialog', () => {
  beforeEach(() => {
    i18n.global.locale.value = 'en'
  })

  it('preselects going back to the previous session and names its place', async () => {
    const { wrapper, confirm } = mountDialog({ holdsPosition: true, previous: PREVIOUS })
    expect(wrapper.get('[role="status"]').text()).toBe('Your place is where this session ended.')
    expect((wrapper.find('input[value="restore"]').element as HTMLInputElement).checked).toBe(true)
    expect(wrapper.text()).toContain('63.5%')

    confirm.vm.$emit('confirm')
    expect(wrapper.emitted('confirm')).toEqual([[true]])
  })

  it('keeps the position when that is chosen', async () => {
    const { wrapper, confirm } = mountDialog({ holdsPosition: true, previous: PREVIOUS })
    await wrapper.find('input[value="stay"]').setValue()

    confirm.vm.$emit('confirm')
    expect(wrapper.emitted('confirm')).toEqual([[false]])
  })

  it.each([
    ['the position is not from this session', { holdsPosition: false, previous: null }, false, 'is not where this session ended'],
    ['there is nothing to go back to', { holdsPosition: true, previous: null }, false, 'no earlier session'],
    ['the check failed', null, true, 'could not be checked'],
  ])('says the position stays when %s', (_case, preview, failed, words) => {
    const { wrapper, confirm } = mountDialog(preview, failed)
    expect(wrapper.get('[role="status"]').text()).toContain(words)
    expect(wrapper.get('[role="status"]').text()).toContain('stays where it is')
    expect(confirm.props('confirmDisabled')).toBe(false)
    expect(wrapper.find('input').exists()).toBe(false)

    confirm.vm.$emit('confirm')
    expect(wrapper.emitted('confirm')).toEqual([[false]])
  })

  it('waits for the check before it can delete', () => {
    expect(mountDialog(null).confirm.props('confirmDisabled')).toBe(true)
  })
})
