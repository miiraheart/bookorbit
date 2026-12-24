import { onMounted, onUnmounted } from 'vue'
import { keyBelongsToTarget } from '@/lib/key-target'

interface TtsKeyboardActions {
  togglePlayPause: () => void
  prevBlock: () => void
  nextBlock: () => void
  increaseSpeed: () => void
  decreaseSpeed: () => void
}

/**
 * `isPlaying` keeps the arrows for page turns while a player is only open and paused (a narrated
 * book shows its player as it opens): they move by sentence only while narration speaks.
 */
export function useTtsKeyboard(isActive: () => boolean, actions: TtsKeyboardActions, isPlaying: () => boolean = isActive) {
  /**
   * Runs the narration action for a key and returns whether it took the key. The page key handler
   * calls this first, also for keys pressed inside the book's own frame, so a key is acted on once.
   */
  function handleKey(event: KeyboardEvent): boolean {
    if (event.defaultPrevented || !isActive() || keyBelongsToTarget(event)) return false
    switch (event.key) {
      case ' ':
        actions.togglePlayPause()
        break
      case 'ArrowLeft':
        if (!isPlaying()) return false
        actions.prevBlock()
        break
      case 'ArrowRight':
        if (!isPlaying()) return false
        actions.nextBlock()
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

  onMounted(() => window.addEventListener('keydown', handleKeydown))
  onUnmounted(() => window.removeEventListener('keydown', handleKeydown))

  return { handleKey }
}
