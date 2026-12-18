import { inject, provide, type InjectionKey } from 'vue'
import type { BulkRequestItemPayload, DiscoverItem } from '@bookorbit/types'
import { useBulkSelection, type BulkSelection } from '@/features/bulk-request/composables/useBulkSelection'
import { useGoodreadsBulkPayloads } from '@/features/bulk-request/composables/useGoodreadsBulkPayloads'
import { canRequestItem } from '../lib/discoverItem'

export interface DiscoverBulk {
  selection: BulkSelection
  payloadFor: (item: DiscoverItem) => BulkRequestItemPayload
}

const DISCOVER_BULK: InjectionKey<DiscoverBulk> = Symbol('discover-bulk')

/** Select mode for a Discover page: every card under it can be picked for a bulk request. */
export function provideDiscoverBulk(): DiscoverBulk {
  const selection = useBulkSelection()
  const { payloadFor } = useGoodreadsBulkPayloads()
  const bulk = { selection, payloadFor }
  provide(DISCOVER_BULK, bulk)
  return bulk
}

export function useDiscoverBulk(): DiscoverBulk | null {
  return inject(DISCOVER_BULK, null)
}

/** The payloads of a page's items for "select all on this page", each book once, the ones that can be asked for. */
export function uniquePayloads(items: DiscoverItem[], payloadFor: (item: DiscoverItem) => BulkRequestItemPayload): BulkRequestItemPayload[] {
  const seen = new Set<string>()
  return items.filter((item) => canRequestItem(item) && !seen.has(item.key) && seen.add(item.key)).map(payloadFor)
}
