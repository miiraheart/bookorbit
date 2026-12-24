import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { bookAreaOverlap, useMiniPlayerClearance, useMiniPlayerSpace } from './useMiniPlayerSpace'

function rectAt(top: number, bottom: number): DOMRect {
  return { top, bottom, left: 0, right: 390, width: 390, height: bottom - top, x: 0, y: top, toJSON: () => ({}) } as DOMRect
}

describe('room the read-along mini player takes', () => {
  afterEach(() => useMiniPlayerSpace().setSpace(0))

  it('reserves only the part of the book area the closed player covers', () => {
    expect(bookAreaOverlap({ areaBottom: 844, viewportHeight: 844, space: 120 })).toBe(120)
    expect(bookAreaOverlap({ areaBottom: 800, viewportHeight: 844, space: 120 })).toBe(76)
    expect(bookAreaOverlap({ areaBottom: 700, viewportHeight: 844, space: 120 })).toBe(0)
    expect(bookAreaOverlap({ areaBottom: 844, viewportHeight: 844, space: 0 })).toBe(0)
  })

  it('gives the book area its bottom clearance while the player shows, and none once it goes', async () => {
    let clearance!: ReturnType<typeof useMiniPlayerClearance>
    const area = ref<HTMLElement | null>(null)
    const wrapper = mount(
      defineComponent({
        setup() {
          clearance = useMiniPlayerClearance(area)
          return () => h('div', { ref: area })
        },
      }),
      { attachTo: document.body },
    )
    area.value!.getBoundingClientRect = () => rectAt(0, window.innerHeight)
    useMiniPlayerSpace().setSpace(132)
    await nextTick()
    expect(clearance.value).toBe(132)
    useMiniPlayerSpace().setSpace(0)
    await nextTick()
    expect(clearance.value).toBe(0)
    wrapper.unmount()
  })

  it('follows the book area when it appears after mounting', async () => {
    let clearance!: ReturnType<typeof useMiniPlayerClearance>
    const area = ref<HTMLElement | null>(null)
    const shown = ref(false)
    const wrapper = mount(
      defineComponent({
        setup() {
          clearance = useMiniPlayerClearance(area)
          return () => (shown.value ? h('div', { ref: area }) : null)
        },
      }),
      { attachTo: document.body },
    )
    useMiniPlayerSpace().setSpace(100)
    await nextTick()
    expect(clearance.value).toBe(0)
    const original = HTMLElement.prototype.getBoundingClientRect
    HTMLElement.prototype.getBoundingClientRect = () => rectAt(0, window.innerHeight)
    try {
      shown.value = true
      await nextTick()
      await nextTick()
      expect(clearance.value).toBe(100)
    } finally {
      HTMLElement.prototype.getBoundingClientRect = original
      wrapper.unmount()
    }
  })
})
