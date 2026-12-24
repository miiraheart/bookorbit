import { onMounted, onUnmounted } from 'vue'
import { keyBelongsToTarget, watchFocusOrigin } from '@/lib/key-target'

interface TtsKeyboardActions {
  togglePlayPause: () => void
  prevBlock: () => void
  nextBlock: () => void
  increaseSpeed: () => void
  decreaseSpeed: () => void
}

/**
 * `isPlaying` keeps the arrows for page turns while a player is only open and paused (a narrated
 * book shows its player as it opens): they move by sentence only while narration speaks, in the
 * direction the pages turn (`isRightToLeft`).
 */
export function useTtsKeyboard(isActive: () => boolean, actions: TtsKeyboardActions, isPlaying: () => boolean, isRightToLeft: () => boolean) {
  /**
   * Runs the narration action for a key and returns whether it took the key. The page key handler
   * calls this first, also for keys pressed inside the book's own frame, so a key is acted on once.
   */
  function handleKey(event: KeyboardEvent): boolean {
    if (event.defaultPrevented || !isActive() || keyBelongsToTarget(event)) return false
    switch (event.key) {
      case ' ':
        if (event.shiftKey) return false
        actions.togglePlayPause()
        break
      case 'ArrowLeft':
        if (!isPlaying()) return false
        if (isRightToLeft()) actions.nextBlock()
        else actions.prevBlock()
        break
      case 'ArrowRight':
        if (!isPlaying()) return false
        if (isRightToLeft()) actions.prevBlock()
        else actions.nextBlock()
        break
      case '+':
      case '=':
        actions.increaseSpeed()
        break
      case '-':
        actions.decreaseSpeed()
        break
      default:
        return false
    }
    event.preventDefault()
    return true
  }

  function handleKeydown(event: KeyboardEvent) {
    handleKey(event)
  }

  onMounted(() => {
    watchFocusOrigin(document)
    window.addEventListener('keydown', handleKeydown)
  })
  onUnmounted(() => window.removeEventListener('keydown', handleKeydown))

  return { handleKey }
}
