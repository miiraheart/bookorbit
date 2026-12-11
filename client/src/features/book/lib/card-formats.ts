import { formatOfKey, getBookMediaKind, isReadAlongFormatKey, type BookCardLinkInfo, type ConcreteBookMediaKind } from '@bookorbit/types'
import { cardFormatBadges, type CardFormatBadge } from './book-link'

const KIND_ORDER: readonly ConcreteBookMediaKind[] = ['ebook', 'comic', 'audiobook']

export type CardFormatKind = {
  kind: ConcreteBookMediaKind
  /** The first format of this kind: the card's own before a linked edition's. */
  lead: string
  /** How many other file types of the same kind the work has. */
  extra: number
  badges: CardFormatBadge[]
}

/**
 * What the work has, one entry per kind (book first, then comic, then audiobook), whichever record or
 * library holds it. A kind the work lacks has no entry.
 */
export function cardFormatKinds(ownKeys: readonly string[], linked: BookCardLinkInfo | null | undefined): CardFormatKind[] {
  const badges = cardFormatBadges(
    ownKeys.map((key) => formatOfKey(key)),
    linked,
  )
  return KIND_ORDER.flatMap((kind) => {
    const ofKind = badges.filter((badge) => getBookMediaKind(badge.key) === kind)
    return ofKind.length > 0 ? [{ kind, lead: ofKind[0]!.key, extra: ofKind.length - 1, badges: ofKind }] : []
  })
}

/** An EPUB with its narration built in reads along on its own, as a built pair does. */
export function hasBuiltInReadAlong(ownKeys: readonly string[]): boolean {
  return ownKeys.some((key) => isReadAlongFormatKey(key))
}
