import type { BookCard } from '@bookorbit/types'

/**
 * Puts the collection's cards in queue order. Cards the queue does not list, such as a second
 * edition another client added, are dropped, and queued books the viewer cannot see have no card.
 */
export function orderQueueCards(cards: BookCard[], queueBookIds: number[]): BookCard[] {
  const byId = new Map(cards.map((card) => [card.id, card]))
  return queueBookIds.map((id) => byId.get(id)).filter((card): card is BookCard => card !== undefined)
}
