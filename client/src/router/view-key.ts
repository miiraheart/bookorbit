import type { LocationQueryValue, RouteLocationNormalizedLoaded } from 'vue-router'

/** The reader a format opens; no format opens the EPUB reader, so the two share a key. */
function readerFormatKey(format: LocationQueryValue | LocationQueryValue[] | undefined): string {
  const value = Array.isArray(format) ? format[0] : format
  return (value || 'epub').toLowerCase()
}

/**
 * Views are keyed by their matched path, so navigating between two params of the same route reuses
 * the mounted component. Routes marked `remountOnParamChange` opt out: the reader reads its book,
 * file and format once at setup, so moving to another book would otherwise leave it on the old file.
 * The reader's key also holds its format: a file named `.epub` that is really a PDF reopens in the
 * PDF reader on the same path.
 */
export function resolveRouteViewKey(route: RouteLocationNormalizedLoaded): string {
  if (route.meta.remountOnParamChange === true) {
    return route.name === 'reader' ? `${route.path}#${readerFormatKey(route.query?.format)}` : route.path
  }
  return route.matched[0]?.path ?? route.path
}
