import { afterEach, describe, expect, it } from 'vitest'
import { keyBelongsToTarget } from '../key-target'

/** Asks during dispatch, where composedPath() still holds the target, as a real key handler does. */
function pressed(target: HTMLElement, key: string, init: KeyboardEventInit = {}): boolean {
  let belongs: boolean | undefined
  window.addEventListener('keydown', (event) => (belongs = keyBelongsToTarget(event)), { once: true })
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init }))
  if (belongs === undefined) throw new Error('the key never reached the window')
  return belongs
}

/** jsdom counts any focus as keyboard focus; a click leaves a button focused without it. */
function focusedByPointer(element: HTMLElement): void {
  const matches = element.matches.bind(element)
  element.matches = ((selector: string) => (selector === ':focus-visible' ? false : matches(selector))) as typeof element.matches
}

/** The keyboard always lands on the focused element, so the control under test has focus. */
function place(html: string): HTMLElement {
  document.body.innerHTML = html
  const target = document.body.querySelector('[data-target]') as HTMLElement
  target.focus()
  return target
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
  ])('leaves %s its own key', (_label, html, key) => {
    expect(pressed(place(html), key)).toBe(true)
  })

  it.each([
    ['the page', '<div data-target tabindex="0"></div>', ' '],
    ['the page', '<div data-target tabindex="0"></div>', 'ArrowRight'],
    ['a button, for the arrows', '<button data-target>Go</button>', 'ArrowLeft'],
    ['a link, for Space, which only Enter follows', '<a href="#x" data-target>x</a>', ' '],
    [
      'a view with its own keys, which keeps only the page under it from turning',
      '<div data-reader-own-keys><span tabindex="0" data-target>line</span></div>',
      ' ',
    ],
  ])('lets %s key go to the reader', (_label, html, key) => {
    expect(pressed(place(html), key)).toBe(false)
  })

  it('lets Space and Enter go to the reader when a click, not the keyboard, left a button focused', () => {
    const button = place('<button data-target>Contents</button>')
    button.focus()
    focusedByPointer(button)
    expect(pressed(button, ' ')).toBe(false)
    expect(pressed(button, 'Enter')).toBe(false)
  })

  it('reads the key target from inside a shadow root', () => {
    const host = place('<div data-target></div>')
    const button = host.attachShadow({ mode: 'open' }).appendChild(document.createElement('button'))
    button.focus()
    expect(pressed(button, ' ', { composed: true })).toBe(true)
  })

  it('leaves a key typed into editable text to it', () => {
    const editor = place('<div data-target tabindex="0">notes</div>')
    Object.defineProperty(editor, 'isContentEditable', { value: true })
    expect(pressed(editor, ' ')).toBe(true)
  })

  it('leaves any key pressed with Ctrl, Alt or Meta to the browser', () => {
    const page = place('<div data-target tabindex="0"></div>')
    expect(pressed(page, 'ArrowRight', { ctrlKey: true })).toBe(true)
    expect(pressed(page, ' ', { metaKey: true })).toBe(true)
    expect(pressed(page, 'ArrowLeft', { altKey: true })).toBe(true)
  })
})
