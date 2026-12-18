/** Below this many listed books a source may shrink freely; above it, losing more than half in one push is suspect. */
export const SUSPECT_PUSH_MIN_ITEMS = 20;

/**
 * A push that would drop more than half of a source holding many books is most likely a page that
 * parsed to nothing, not a real clear-out. It is refused unless a person confirmed the drop; the sync
 * job never confirms one.
 */
export function pushVerdict(activeBefore: number, incoming: number, confirmDrop: boolean): 'accept' | 'refuse' {
  if (confirmDrop || activeBefore < SUSPECT_PUSH_MIN_ITEMS || incoming * 2 >= activeBefore) return 'accept';
  return 'refuse';
}
