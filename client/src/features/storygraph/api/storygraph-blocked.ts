/** The server's code when StoryGraph's bot check blocks it; nothing was read or written. */
export const STORYGRAPH_BLOCKED_ERROR_CODE = 'STORYGRAPH_BLOCKED'

export class StorygraphBlockedApiError extends Error {
  constructor(readonly retryAt: string | null) {
    super('StoryGraph is blocking the server (bot check)')
    this.name = 'StorygraphBlockedApiError'
  }
}

/** Reads a failed answer's body: the bot check becomes its own error, anything else the caller's message. */
export async function storygraphFailure(res: Response, fallback: string): Promise<Error> {
  const body = (await res.json().catch(() => null)) as { errorCode?: unknown; errorMeta?: { retryAt?: unknown } } | null
  if (body?.errorCode !== STORYGRAPH_BLOCKED_ERROR_CODE) return new Error(fallback)
  return new StorygraphBlockedApiError(typeof body.errorMeta?.retryAt === 'string' ? body.errorMeta.retryAt : null)
}
