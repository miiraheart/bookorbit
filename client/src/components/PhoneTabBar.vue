<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Menu } from '@lucide/vue'
import { useSidebar } from '@/components/ui/sidebar'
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
const needsYou = useJobsNeedsYou()
const descriptionId = useId()

/** While she types, the keyboard needs the room; native tab bars step aside the same way. */
const typing = ref(false)
const shown = computed(() => isMobile.value && enabled.value && !typing.value)

const BAR_SPACE = 'calc(3.5rem + var(--shell-gap))'
watch(shown, (value) => document.documentElement.style.setProperty('--bottom-chrome', value ? BAR_SPACE : '0px'), { immediate: true })

function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true
  return target instanceof HTMLInputElement && !['button', 'checkbox', 'color', 'radio', 'range', 'reset', 'submit', 'file'].includes(target.type)
}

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
  document.removeEventListener('focusin', handleFocusIn)
  document.removeEventListener('focusout', handleFocusOut)
  document.documentElement.style.setProperty('--bottom-chrome', '0px')
})

function accessibleName(tab: PhoneTab): string {
  return tab.badge?.label ? `${tab.label}, ${tab.badge.label}` : tab.label
}

function handleSearch() {
  openPalette()
}

function handleMore() {
  setOpenMobile(true)
}

const tabClass =
  'relative flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-md px-1 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground motion-reduce:transition-none'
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
        :class="[tabClass, tab.isActive ? 'bg-(--shell-accent-wash) text-primary' : 'text-muted-foreground hover:text-foreground']"
        :aria-current="tab.isActive ? 'page' : undefined"
        :aria-label="accessibleName(tab)"
        :data-phone-tab="tab.id"
      >
        <component :is="tab.icon" :size="20" aria-hidden="true" />
        <span class="w-full truncate text-center">{{ tab.label }}</span>
        <span
          v-if="tab.badge || tab.signal?.failed"
          class="pointer-events-none absolute end-[calc(50%-1.1rem)] top-1 size-2 rounded-full ring-2 ring-(--shell-surface)"
          :class="tab.signal?.failed ? 'bg-destructive' : 'bg-primary'"
          aria-hidden="true"
        />
      </RouterLink>
      <button
        v-else
        type="button"
        :class="[tabClass, 'text-muted-foreground hover:text-foreground']"
        :aria-label="tab.label"
        :data-phone-tab="tab.id"
        @click="handleSearch"
      >
        <component :is="tab.icon" :size="20" aria-hidden="true" />
        <span class="w-full truncate text-center">{{ tab.label }}</span>
      </button>
    </template>
    <button
      type="button"
      :class="[tabClass, 'text-muted-foreground hover:text-foreground']"
      aria-haspopup="dialog"
      :aria-expanded="openMobile"
      :aria-describedby="needsYou > 0 ? descriptionId : undefined"
      data-phone-tab="more"
      @click="handleMore"
    >
      <Menu :size="20" aria-hidden="true" />
      <span class="w-full truncate text-center">{{ t('components.phoneTabs.more') }}</span>
      <JobsNeedsYouDot :description-id="descriptionId" ring="shell" />
    </button>
  </nav>
</template>
