import { describe, expect, it } from 'vitest'

import { StorygraphBlockedApiError, storygraphFailure } from '../storygraph-blocked'

function response(body: unknown): Response {
  return { json: () => (body === undefined ? Promise.reject(new Error('no body')) : Promise.resolve(body)) } as unknown as Response
}

describe('storygraphFailure', () => {
  it('turns the server’s bot check answer into its own error, with the retry time', async () => {
    const error = await storygraphFailure(response({ errorCode: 'STORYGRAPH_BLOCKED', errorMeta: { retryAt: '2026-12-17T12:30:00.000Z' } }), 'Failed')
    expect(error).toBeInstanceOf(StorygraphBlockedApiError)
    expect((error as StorygraphBlockedApiError).retryAt).toBe('2026-12-17T12:30:00.000Z')
  })

  it('keeps any other failure the caller’s plain error, body or not', async () => {
    expect(await storygraphFailure(response({ errorCode: 'OTHER' }), 'Failed to validate cookies')).toEqual(new Error('Failed to validate cookies'))
    expect(await storygraphFailure(response(undefined), 'Failed to validate cookies')).not.toBeInstanceOf(StorygraphBlockedApiError)
  })
})
