import { readonly, ref } from 'vue'

const BAR_SPACE = 'calc(3.5rem + var(--shell-gap))'
const shown = ref(false)

/**
 * The room the phone tab bar takes at the bottom of the window. Things fixed to the window clear
 * it through `--bottom-chrome`; anything that measures its own position watches `shown`, since the
 * variable moves it without resizing it.
 */
export function useBottomChrome() {
  function setShown(value: boolean): void {
    shown.value = value
    document.documentElement.style.setProperty('--bottom-chrome', value ? BAR_SPACE : '0px')
  }

  return { shown: readonly(shown), setShown }
}
