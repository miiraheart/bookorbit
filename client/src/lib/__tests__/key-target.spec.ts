import { afterEach, describe, expect, it } from 'vitest'
import { keyBelongsToTarget } from '../key-target'

function press(target: HTMLElement, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  let seen!: KeyboardEvent
  target.addEventListener('keydown', (event) => (seen = event), { once: true })
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init }))
  return seen
}

function place(html: string): HTMLElement {
  document.body.innerHTML = html
  return document.body.querySelector('[data-target]') as HTMLElement
}

describe('keys a focused control keeps for itself', () => {
  afterEach(() => (document.body.innerHTML = ''))

  it.each([
    ['a button', '<button data-target>Go</button>', ' '],
    ['a button', '<button data-target>Go</button>', 'Enter'],
    ['a switch', '<div role="switch" tabindex="0" data-target></div>', ' '],
    ['a link', '<a href="#x" data-target>x</a>', 'Enter'],
    ['a slider', '<div role="slider" tabindex="0" data-target></div>', 'ArrowRight'],
    ['a range input', '<input type="range" data-target>', 'ArrowLeft'],
    ['a text field', '<input data-target>', ' '],
    ['a text area', '<textarea data-target></textarea>', 'ArrowLeft'],
    ['a select', '<select data-target></select>', 'ArrowRight'],
    ['a radio in a group', '<div role="radiogroup"><div role="radio" tabindex="0" data-target></div></div>', 'ArrowRight'],
    ['a view with its own keys', '<div data-reader-own-keys><span tabindex="0" data-target>line</span></div>', ' '],
  ])('leaves %s its own key', (_label, html, key) => {
    expect(keyBelongsToTarget(press(place(html), key))).toBe(true)
  })

  it.each([
    ['the page', '<div data-target tabindex="0"></div>', ' '],
    ['the page', '<div data-target tabindex="0"></div>', 'ArrowRight'],
    ['a button, for the arrows', '<button data-target>Go</button>', 'ArrowLeft'],
  ])('lets %s key go to the reader', (_label, html, key) => {
    expect(keyBelongsToTarget(press(place(html), key))).toBe(false)
  })

  it('leaves any key pressed with Ctrl, Alt or Meta to the browser', () => {
    const page = place('<div data-target tabindex="0"></div>')
    expect(keyBelongsToTarget(press(page, 'ArrowRight', { ctrlKey: true }))).toBe(true)
    expect(keyBelongsToTarget(press(page, ' ', { metaKey: true }))).toBe(true)
    expect(keyBelongsToTarget(press(page, 'ArrowLeft', { altKey: true }))).toBe(true)
  })
})
