/**
 * Grid columns for book covers: each track is exactly the chosen cover size, never stretched to fill
 * the row, so a book card is the same size on every page whatever width that page has left.
 * A track narrower than one cover only happens when the page itself is.
 */
export function bookGridColumns(coverPx: number): string {
  return `repeat(auto-fill, min(100%, ${coverPx}px))`
}
