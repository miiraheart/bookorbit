/**
 * Signals for listeners that must all go when the reader closes, on chapter documents that live in
 * their own frames. Each target gets its own controller, made in the target's own realm (an engine
 * may refuse a signal from another window), and is held weakly, so a chapter the renderer unloaded
 * can be freed before the reader closes.
 */
export function closingListeners() {
  const controllers = new WeakMap<object, AbortController>()
  const live = new Set<WeakRef<AbortController>>()

  /** `realm` is the document whose window the target belongs to, for targets that do not say (a font set). */
  function signalFor(target: object, realm?: Document): AbortSignal {
    let controller = controllers.get(target)
    if (!controller) {
      const view = realm?.defaultView ?? (target as Document).defaultView ?? (target as Node).ownerDocument?.defaultView
      const Controller = (view as (Window & typeof globalThis) | null | undefined)?.AbortController ?? AbortController
      controller = new Controller()
      controllers.set(target, controller)
      live.add(new WeakRef(controller))
    }
    return controller.signal
  }

  function closeAll() {
    for (const ref of live) ref.deref()?.abort()
    live.clear()
  }

  return { signalFor, closeAll }
}
