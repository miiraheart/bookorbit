<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'
import { toast } from 'vue-sonner'
import { Sparkles } from '@lucide/vue'
import type { WatchUpgrade, WatchUpgradeOffer } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { errorMessage } from '@/lib/api-json'
import { fetchUpgradeOffers, fetchUpgrades, keepBothCopies, removeOldCopy, requestBetterEdition } from '../api/watches.api'
import { SERIES_CATALOG_MESSAGE_ROOT, installSeriesCatalogMessages } from '../i18n'

installSeriesCatalogMessages()

/** Better editions that landed: the old copy stays until she removes it here, or keeps both. */
const emit = defineEmits<{ changed: [] }>()
const { t } = useI18n()
function st(key: string, params: Record<string, unknown> = {}): string {
  return t(`${SERIES_CATALOG_MESSAGE_ROOT}.${key}`, params)
}
const { hasPermission } = usePermissions()
const upgrades = ref<WatchUpgrade[]>([])
const offers = ref<WatchUpgradeOffer[]>([])
const asking = ref<number | null>(null)
const confirming = ref<number | null>(null)
const busy = ref<number | null>(null)

async function load() {
  const [landed, found] = await Promise.allSettled([fetchUpgrades(), fetchUpgradeOffers()])
  upgrades.value = landed.status === 'fulfilled' ? landed.value : []
  offers.value = found.status === 'fulfilled' ? found.value : []
}

async function handleGetBetter(offer: WatchUpgradeOffer) {
  asking.value = offer.trackId
  try {
    await requestBetterEdition(offer.trackId)
    offers.value = offers.value.filter((entry) => entry.trackId !== offer.trackId)
    toast.success(st('upgrades.requested'))
  } catch (reason) {
    toast.error(errorMessage(reason, `${SERIES_CATALOG_MESSAGE_ROOT}.saveFailed`))
  } finally {
    asking.value = null
  }
}

function movedText(upgrade: WatchUpgrade): string {
  return upgrade.moved.map((entry) => st(`upgrades.moved.${entry}`)).join(', ')
}

async function answer(upgrade: WatchUpgrade, remove: boolean) {
  busy.value = upgrade.id
  try {
    if (remove) {
      await removeOldCopy(upgrade.id)
      toast.success(st('upgrades.removed'))
    } else {
      await keepBothCopies(upgrade.id)
    }
    upgrades.value = upgrades.value.filter((entry) => entry.id !== upgrade.id)
    emit('changed')
  } catch (reason) {
    toast.error(errorMessage(reason, `${SERIES_CATALOG_MESSAGE_ROOT}.saveFailed`))
  } finally {
    busy.value = null
    confirming.value = null
  }
}

onMounted(() => void load())
</script>

<template>
  <div v-if="upgrades.length || offers.length" class="space-y-2" data-testid="series-upgrades">
    <article v-for="offer in offers" :key="`offer-${offer.trackId}`" class="flex flex-wrap items-start gap-3 rounded-xl border border-border bg-card p-3 text-sm" data-testid="series-upgrade-offer">
      <Sparkles class="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
      <div class="min-w-0 flex-1">
        <p class="font-medium">{{ st('upgrades.offerTitle', { title: `${offer.title} (${st(`formats.${offer.mediaKind}`)})` }) }}</p>
        <p class="text-muted-foreground">{{ offer.releaseTitle ? st('upgrades.offerBody', { release: offer.releaseTitle }) : st('upgrades.offerBodyPlain') }}</p>
      </div>
      <Button size="sm" :disabled="asking === offer.trackId" data-testid="series-upgrade-get" @click="handleGetBetter(offer)">{{ st('upgrades.getBetter') }}</Button>
    </article>
    <article v-for="upgrade in upgrades" :key="upgrade.id" class="flex flex-wrap items-start gap-3 rounded-xl border border-primary/30 bg-primary/5 p-3 text-sm" data-testid="series-upgrade">
      <Sparkles class="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
      <div class="min-w-0 flex-1">
        <p class="font-medium">{{ st('upgrades.title', { title: upgrade.newTitle ?? upgrade.oldTitle ?? '' }) }}</p>
        <p class="text-muted-foreground">{{ upgrade.moved.length ? st('upgrades.body', { moved: movedText(upgrade) }) : st('upgrades.bodyNothing') }}</p>
      </div>
      <div class="flex flex-wrap gap-2">
        <Button size="sm" variant="ghost" as-child>
          <RouterLink :to="{ name: 'book-detail', params: { bookId: upgrade.newBookId } }">{{ st('upgrades.open') }}</RouterLink>
        </Button>
        <template v-if="hasPermission('library_delete_books')">
          <Button
            v-if="confirming === upgrade.id"
            size="sm"
            variant="destructive"
            :disabled="busy === upgrade.id"
            data-testid="series-upgrade-confirm-remove"
            @click="answer(upgrade, true)"
          >
            {{ st('upgrades.confirmRemove') }}
          </Button>
          <Button v-else size="sm" variant="outline" data-testid="series-upgrade-remove" @click="confirming = upgrade.id">{{ st('upgrades.remove') }}</Button>
        </template>
        <Button size="sm" variant="ghost" :disabled="busy === upgrade.id" data-testid="series-upgrade-keep" @click="answer(upgrade, false)">{{ st('upgrades.keep') }}</Button>
      </div>
    </article>
  </div>
</template>
