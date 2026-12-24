/** Whether the page is on screen. Without a document (a test or a worker) it counts as visible. */
export function isPageVisible(): boolean {
  return typeof document === 'undefined' || document.visibilityState === 'visible'
}
