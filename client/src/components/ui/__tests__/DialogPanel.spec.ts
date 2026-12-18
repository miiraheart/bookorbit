import { flushPromises, mount } from '@vue/test-utils'
import { DialogRoot, DialogTitle } from 'reka-ui'
import { defineComponent, h } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import DialogPanel from '@/components/ui/DialogPanel.vue'

function mountPanel(panelProps: Record<string, unknown> = {}) {
  const Host = defineComponent({
    setup: () => () =>
      h(DialogRoot, { open: true }, () => h(DialogPanel, { 'data-testid': 'panel', ...panelProps }, () => [h(DialogTitle, () => 'Rename device')])),
  })
  return mount(Host, { attachTo: document.body })
}

function panel() {
  return document.body.querySelector<HTMLElement>('[data-testid="panel"]')!
}

function overlay() {
  return [...document.body.querySelectorAll<HTMLElement>('div')].find((el) => el.className.includes('bg-scrim'))!
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('DialogPanel', () => {
  it('frames the panel with the dialog role variables and dims the page above everything by default', async () => {
    const wrapper = mountPanel({ class: 'max-w-md p-6' })
    await flushPromises()

    expect(panel().textContent).toContain('Rename device')
    expect(panel().className).toContain('bg-(--overlay-dialog-fill)')
    expect(panel().className).toContain('rounded-(--overlay-dialog-radius)')
    expect(panel().className).toContain('max-w-md')
    expect(panel().className).toContain('z-[70]')
    expect(overlay().className).toContain('z-[70]')
    wrapper.unmount()
  })

  it('puts the overlay and the panel on the same chosen layer', async () => {
    const wrapper = mountPanel({ layer: 'base' })
    await flushPromises()

    expect(panel().className).toContain('z-50')
    expect(overlay().className).toContain('z-50')
    wrapper.unmount()
  })

  it('rises from the bottom on phones and centres from md up as a sheet-on-phone', async () => {
    const wrapper = mountPanel({ placement: 'sheet-on-phone' })
    await flushPromises()

    expect(panel().className).toContain('bottom-0')
    expect(panel().className).toContain('rounded-t-2xl')
    expect(panel().className).toContain('md:rounded-(--overlay-dialog-radius)')
    expect(panel().className).not.toContain(' rounded-(--overlay-dialog-radius)')
    wrapper.unmount()
  })

  it('lets a caller class override the default width', async () => {
    const wrapper = mountPanel({ class: 'w-[min(40rem,calc(100%-2rem))]' })
    await flushPromises()

    expect(panel().className).toContain('w-[min(40rem,calc(100%-2rem))]')
    expect(panel().className).not.toContain('w-[calc(100%-2rem)]')
    wrapper.unmount()
  })
})
