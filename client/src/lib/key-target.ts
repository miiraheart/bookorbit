const ACTIVATE_KEYS = new Set([' ', 'Enter'])
const ARROW_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'])

const TEXT_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT'])
const PRESSABLE =
  'button, a[href], summary, [role="button"], [role="switch"], [role="checkbox"], [role="radio"], [role="tab"], [role="menuitem"], [role="option"], [role="link"]'
const ARROW_WIDGETS =
  '[role="slider"], [role="spinbutton"], [role="radiogroup"], [role="radio"], [role="tablist"], [role="tab"], [role="listbox"], [role="option"], [role="menu"], [role="menuitem"], [role="grid"], [role="tree"]'

/**
 * True when a page-wide key handler (page turns, narration keys) must leave this key alone: it is
 * typed into a field, it presses or moves the focused control, a view marked `data-reader-own-keys`
 * handles it, or a modifier makes it a browser or system shortcut.
 */
export function keyBelongsToTarget(event: KeyboardEvent): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey) return true
  const target = (event.composedPath?.()[0] ?? event.target) as Element | null
  if (!target || typeof (target as Element).closest !== 'function') return false
  const element = target as HTMLElement
  if (TEXT_TAGS.has(element.tagName) || element.isContentEditable) return true
  if (element.closest('[data-reader-own-keys]')) return true
  if (ACTIVATE_KEYS.has(event.key) && element.closest(PRESSABLE)) return true
  if (ARROW_KEYS.has(event.key) && element.closest(ARROW_WIDGETS)) return true
  return false
}
