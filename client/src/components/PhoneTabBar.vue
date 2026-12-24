<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Menu } from '@lucide/vue'
import { useSidebar } from '@/components/ui/sidebar'
import { useBottomChrome } from '@/composables/useBottomChrome'
import { usePhoneTabs, type PhoneTab } from '@/composables/usePhoneTabs'
import { useCommandPalette } from '@/features/command-palette/composables/useCommandPalette'
import JobsNeedsYouDot from '@/features/jobs/components/JobsNeedsYouDot.vue'
import { useJobsNeedsYou } from '@/features/jobs/composables/useJobsSummary'

/**
 * The phone's bottom bar: four places she chose and More, which opens the drawer with everything
 * else. It sits in the layout under the page, so pages and their sticky bars end above it; things
 * fixed to the window clear it through `--bottom-chrome`.
 */
const { t } = useI18n()
const { isMobile, openMobile, setOpenMobile } = useSidebar()
const { tabs, enabled } = usePhoneTabs()
const { openPalette } = useCommandPalette()
const { setShown } = useBottomChrome()
const needsYou = useJobsNeedsYou()
const descriptionId = useId()

/** While she types, the keyboard needs the room; native tab bars step aside the same way. */
const typing = ref(false)
const shown = computed(() => isMobile.value && enabled.value && !typing.value)

watch(shown, setShown, { immediate: true })

function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true
  return target instanceof HTMLInputElement && !['button', 'checkbox', 'color', 'radio', 'range', 'reset', 'submit', 'file'].includes(target.type)
}

/**
 * A field removed while focused (a page left, the palette closed, a rename done) sends no focusout
 * in most browsers, so while she types, any change to the page asks again whether a field still
 * has focus.
 */
const fieldWatcher = typeof MutationObserver === 'undefined' ? null : new MutationObserver(recheckTyping)

function recheckTyping() {
  const active = document.activeElement
  if (active?.isConnected && isTextField(active)) return
  typing.value = false
}

watch(typing, (value) => {
  if (value) fieldWatcher?.observe(document.body, { childList: true, subtree: true })
  else fieldWatcher?.disconnect()
})

function handleFocusIn(event: FocusEvent) {
  if (isTextField(event.target)) typing.value = true
}

function handleFocusOut(event: FocusEvent) {
  if (!isTextField(event.relatedTarget)) typing.value = false
}

onMounted(() => {
  document.addEventListener('focusin', handleFocusIn)
  document.addEventListener('focusout', handleFocusOut)
})
onUnmounted(() => {
  fieldWatcher?.disconnect()
  document.removeEventListener('focusin', handleFocusIn)
  document.removeEventListener('focusout', handleFocusOut)
  setShown(false)
})

/** Only work waiting on her lights a tab, as in the sidebar: a library total is not news. */
function waitingCount(tab: PhoneTab): number {
  return tab.badge?.tone === 'accent' && tab.badge.value > 0 ? tab.badge.value : 0
}

function hasDot(tab: PhoneTab): boolean {
  return waitingCount(tab) > 0 || tab.signal?.failed === true
}

function accessibleName(tab: PhoneTab): string {
  const count = waitingCount(tab)
  if (count === 0) return tab.label
  return `${tab.label}, ${tab.badge?.label ?? t('components.phoneTabs.waiting', { count })}`
}

function failureId(tab: PhoneTab): string | undefined {
  return tab.signal?.failed ? `${descriptionId}-${tab.id}` : undefined
}

function handleSearch() {
  openPalette()
}

function handleMore() {
  setOpenMobile(true)
}

const tabClass =
  'relative flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-md px-1 text-[11px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground motion-reduce:transition-none'
const labelClass = 'line-clamp-2 w-full break-words text-center leading-[1.1]'
// The label stays in the text colour: a light accent (marigold, yellow) is about 2:1 on the light
// shell, too faint for 11 px text. The wash, the weight, the bar and the icon mark the current tab.
const activeClass = 'bg-(--shell-accent-wash) font-semibold text-foreground'
const idleClass = 'font-medium text-muted-foreground hover:text-foreground'
</script>

<template>
  <nav
    v-if="shown"
    :aria-label="t('components.phoneTabs.label')"
    class="relative z-30 mx-(--shell-gap) mt-(--shell-gap) flex h-14 flex-none shrink-0 items-stretch gap-1 rounded-(--shell-radius) border border-(--shell-border) bg-(--shell-surface) px-1 py-1 shadow-(--shell-shadow) shell-backdrop"
    data-testid="phone-tab-bar"
  >
    <template v-for="tab in tabs" :key="tab.id">
      <RouterLink
        v-if="tab.to"
        :to="tab.to"
        :class="[tabClass, tab.isActive ? activeClass : idleClass]"
        :aria-current="tab.isActive ? 'page' : undefined"
        :aria-label="accessibleName(tab)"
        :aria-describedby="failureId(tab)"
        :data-phone-tab="tab.id"
      >
        <span
          v-if="tab.isActive"
          class="pointer-events-none absolute inset-x-0 top-0 mx-auto h-0.5 w-5 rounded-full bg-primary"
          aria-hidden="true"
          data-phone-tab-indicator
        />
        <component :is="tab.icon" :size="20" :class="tab.isActive ? 'text-primary' : undefined" aria-hidden="true" />
        <span :class="labelClass">{{ tab.label }}</span>
        <span
          v-if="hasDot(tab)"
          class="pointer-events-none absolute end-[calc(50%-1.1rem)] top-1 size-2 rounded-full ring-2 ring-(--shell-surface)"
          :class="tab.signal?.failed ? 'bg-destructive' : 'bg-primary'"
          aria-hidden="true"
          data-phone-tab-dot
        />
        <span v-if="tab.signal?.failed" :id="failureId(tab)" hidden>{{ tab.signal.description }}</span>
      </RouterLink>
      <button v-else type="button" :class="[tabClass, idleClass]" :aria-label="tab.label" :data-phone-tab="tab.id" @click="handleSearch">
        <component :is="tab.icon" :size="20" aria-hidden="true" />
        <span :class="labelClass">{{ tab.label }}</span>
      </button>
    </template>
    <button
      type="button"
      :class="[tabClass, idleClass]"
      aria-haspopup="dialog"
      :aria-expanded="openMobile"
      :aria-describedby="needsYou > 0 ? descriptionId : undefined"
      data-phone-tab="more"
      @click="handleMore"
    >
      <Menu :size="20" aria-hidden="true" />
      <span :class="labelClass">{{ t('components.phoneTabs.more') }}</span>
      <JobsNeedsYouDot :description-id="descriptionId" ring="shell" />
    </button>
  </nav>
</template>
