/**
 * The book page's suggested next step for a format or a read-along the book does not have yet: a
 * soft primary glow with a shimmer on hover, shared so the two offers carry the same weight.
 */
export const BOOK_SUGGESTED_ACTION_CLASS =
  "group/request relative isolate flex h-9 w-full items-center justify-center gap-2 overflow-hidden rounded-md border border-primary/45 bg-linear-to-br from-primary/12 to-card px-3 text-sm font-medium text-foreground shadow-[0_0_12px_color-mix(in_oklch,var(--primary)_22%,transparent)] transition-shadow focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card focus-visible:outline-none disabled:shadow-none disabled:opacity-60 after:pointer-events-none after:absolute after:-inset-y-2 after:-start-[70%] after:z-0 after:w-2/5 after:rotate-24 after:bg-linear-to-r after:from-transparent after:via-primary/22 after:to-transparent after:content-[''] motion-safe:enabled:hover:after:animate-[request-shimmer_700ms_ease-out] motion-safe:enabled:focus-visible:after:animate-[request-shimmer_700ms_ease-out] disabled:after:hidden motion-reduce:transition-none"
