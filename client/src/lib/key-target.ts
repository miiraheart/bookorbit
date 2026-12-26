const ARROW_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'])

const TEXT_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT'])
const SPACE_PRESSABLE =
  'button, summary, [role="button"], [role="switch"], [role="checkbox"], [role="radio"], [role="tab"], [role="menuitem"], [role="option"]'
const ENTER_PRESSABLE = `${SPACE_PRESSABLE}, a[href], [role="link"]`
const ARROW_WIDGETS =
  '[role="slider"], [role="spinbutton"], [role="radiogroup"], [role="radio"], [role="tablist"], [role="tab"], [role="listbox"], [role="option"], [role="menu"], [role="menuitem"], [role="grid"], [role="tree"]'

type FocusOrigin = 'pointer' | 'keyboard'
let lastInput: FocusOrigin = 'keyboard'
const focusOrigins = new WeakMap<EventTarget, FocusOrigin>()
const watched = new WeakSet<EventTarget>()

/**
 * Remembers, in this document, whether each focused element got its focus from a click or from the
 * keyboard. `:focus-visible` cannot tell: browsers turn it on for a clicked button at its first key.
 */
export function watchFocusOrigin(doc: Document): void {
  if (watched.has(doc)) return
  watched.add(doc)
  doc.addEventListener(
    'pointerdown',
    (event) => {
      lastInput = 'pointer'
      // A click on the element that already has focus gives no new focus event.
      for (const element of event.composedPath()) if (focusOrigins.has(element)) focusOrigins.set(element, 'pointer')
    },
    { capture: true, passive: true },
  )
  doc.addEventListener('keydown', () => (lastInput = 'keyboard'), { capture: true, passive: true })
  doc.addEventListener(
    'focusin',
    (event) => {
      const element = event.composedPath()[0] ?? event.target
      if (element) focusOrigins.set(element, lastInput)
    },
    { capture: true, passive: true },
  )
}

/** A click leaves a button focused too; only focus she gave it from the keyboard hands it Space and Enter. */
function focusedFromKeyboard(element: Element): boolean {
  return focusOrigins.get(element) !== 'pointer'
}

/**
 * True when a page-wide key handler (page turns, narration keys) must leave this key alone: it is
 * typed into a field, it presses or moves the control she focused from the keyboard, or a modifier
 * makes it a browser or system shortcut. A view laid over the page keeps the page under it from
 * turning on its own (`data-reader-own-keys`), not narration.
 */
export function keyBelongsToTarget(event: KeyboardEvent): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey) return true
  const target = (event.composedPath?.()[0] ?? event.target) as Element | null
  if (!target || typeof (target as Element).closest !== 'function') return false
  const element = target as HTMLElement
  if (TEXT_TAGS.has(element.tagName) || element.isContentEditable) return true
  const pressable = event.key === ' ' ? SPACE_PRESSABLE : event.key === 'Enter' ? ENTER_PRESSABLE : null
  if (pressable && element.closest(pressable) && focusedFromKeyboard(element)) return true
  if (ARROW_KEYS.has(event.key) && element.closest(ARROW_WIDGETS)) return true
  return false
}
