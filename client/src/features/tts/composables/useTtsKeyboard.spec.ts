import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { mount } from '@vue/test-utils'
import { useTtsKeyboard } from './useTtsKeyboard'

function setup(active = true, playing = active, rightToLeft = false) {
  const actions = {
    togglePlayPause: vi.fn<() => void>(),
    prevBlock: vi.fn<() => void>(),
    nextBlock: vi.fn<() => void>(),
    increaseSpeed: vi.fn<() => void>(),
    decreaseSpeed: vi.fn<() => void>(),
  }
  let keys!: ReturnType<typeof useTtsKeyboard>
  const wrapper = mount(
    defineComponent({
      setup() {
        keys = useTtsKeyboard(
          () => active,
          actions,
          () => playing,
          () => rightToLeft,
        )
        return () => null
      },
    }),
  )
  return { actions, keys, wrapper }
}

function keydown(target: EventTarget, key: string) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  target.dispatchEvent(event)
  return event
}

describe('narration keys', () => {
  afterEach(() => (document.body.innerHTML = ''))

  it('leaves the arrows to turn the page while the player is open but paused, and plays on Space', () => {
    const { actions, keys, wrapper } = setup(true, false)
    const right = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
    expect(keys.handleKey(right)).toBe(false)
    expect(right.defaultPrevented).toBe(false)
    expect(actions.nextBlock).not.toHaveBeenCalled()
    expect(keys.handleKey(new KeyboardEvent('keydown', { key: ' ', cancelable: true }))).toBe(true)
    expect(actions.togglePlayPause).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('plays, pauses and moves by sentence from the page', () => {
    const { actions, wrapper } = setup()
    expect(keydown(document.body, ' ').defaultPrevented).toBe(true)
    keydown(document.body, 'ArrowRight')
    keydown(document.body, 'ArrowLeft')
    expect(actions.togglePlayPause).toHaveBeenCalledTimes(1)
    expect(actions.nextBlock).toHaveBeenCalledTimes(1)
    expect(actions.prevBlock).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('moves with the arrows the way the pages of a right to left book turn', () => {
    const { actions, wrapper } = setup(true, true, true)
    keydown(document.body, 'ArrowLeft')
    expect(actions.nextBlock).toHaveBeenCalledTimes(1)
    expect(actions.prevBlock).not.toHaveBeenCalled()
    keydown(document.body, 'ArrowRight')
    expect(actions.prevBlock).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('leaves Shift and Space to go back a page', () => {
    const { actions, keys, wrapper } = setup()
    const event = new KeyboardEvent('keydown', { key: ' ', shiftKey: true, cancelable: true })
    expect(keys.handleKey(event)).toBe(false)
    expect(event.defaultPrevented).toBe(false)
    expect(actions.togglePlayPause).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('leaves Space to a focused button, which presses it instead of pausing narration', () => {
    const { actions, wrapper } = setup()
    document.body.innerHTML = '<button>Lyrics</button>'
    document.body.querySelector('button')!.focus()
    const event = keydown(document.body.querySelector('button')!, ' ')
    expect(actions.togglePlayPause).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
    wrapper.unmount()
  })

  it('acts once when the page handler already passed the key to it', () => {
    const { actions, keys, wrapper } = setup()
    const onDocument = (event: KeyboardEvent) => keys.handleKey(event)
    document.addEventListener('keydown', onDocument)
    keydown(document.body, 'ArrowRight')
    document.removeEventListener('keydown', onDocument)
    expect(actions.nextBlock).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('takes no key while narration is not running', () => {
    const { actions, keys, wrapper } = setup(false)
    expect(keys.handleKey(new KeyboardEvent('keydown', { key: ' ' }))).toBe(false)
    keydown(document.body, ' ')
    expect(actions.togglePlayPause).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})
