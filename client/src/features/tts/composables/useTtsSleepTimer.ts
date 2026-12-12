import { ref } from 'vue'

const SLEEP_PRESETS_MINUTES = [5, 10, 15, 30, 60] as const

export function useTtsSleepTimer(onExpire: () => void) {
  const activeMinutes = ref<number | null>(null)
  const remainingSeconds = ref<number | null>(null)
  let timer: ReturnType<typeof setInterval> | null = null
  // A deadline, not a countdown: a locked phone throttles the interval, so whoever still runs
  // (the interval, or the audio's own time updates) can tell the timer is due.
  let expiresAt: number | null = null

  function checkExpiry() {
    if (expiresAt === null) return
    const left = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000))
    remainingSeconds.value = left
    if (left > 0) return
    cancelTimer()
    onExpire()
  }

  function startTimer(minutes: number) {
    cancelTimer()
    activeMinutes.value = minutes
    remainingSeconds.value = minutes * 60
    expiresAt = Date.now() + minutes * 60_000
    timer = setInterval(checkExpiry, 1000)
  }

  function cancelTimer() {
    if (timer) {
      clearInterval(timer)
      timer = null
    }
    expiresAt = null
    activeMinutes.value = null
    remainingSeconds.value = null
  }

  return {
    activeMinutes,
    remainingSeconds,
    presets: SLEEP_PRESETS_MINUTES,
    startTimer,
    cancelTimer,
    checkExpiry,
  }
}
