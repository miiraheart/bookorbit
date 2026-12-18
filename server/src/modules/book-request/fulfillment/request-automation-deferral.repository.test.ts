import { drizzle } from 'drizzle-orm/node-postgres';

import * as schema from '../../../db/schema';
import { RequestAutomationDeferralRepository } from './request-automation-deferral.repository';

function makeRepository() {
  const query = vi.fn().mockResolvedValue({ rows: [] });
  const repository = new RequestAutomationDeferralRepository(drizzle({ client: { query } as never, schema }));
  const sent = () => {
    const [first, params] = query.mock.calls[0] as [{ text: string; values?: unknown[] } | string, unknown[] | undefined];
    return typeof first === 'string' ? { text: first, params: params ?? [] } : { text: first.text, params: first.values ?? params ?? [] };
  };
  return { repository, query, sent };
}

describe('RequestAutomationDeferralRepository', () => {
  it('keeps the first deferral of a request, and puts back in line one a drain is running', async () => {
    const { repository, sent } = makeRepository();
    await repository.defer(7, 'approval');
    const { text, params } = sent();
    expect(text).toMatch(/^insert into "request_automation_deferrals"/);
    expect(text).toMatch(/on conflict \("request_id"\) do update set "claim_id" = null, "claimed_at" = null/);
    expect(params).toEqual([7, 'approval']);
  });

  it('claims the oldest deferral not claimed since the given time, skipping a row another server holds, and keeps it', async () => {
    const { repository, query, sent } = makeRepository();
    query.mockResolvedValueOnce({ rows: [{ request_id: '7', trigger: 'retry', claim_id: '00000000-0000-4000-8000-000000000001' }] });
    const staleBefore = new Date('2026-12-18T10:00:00Z');
    await expect(repository.claimNext(staleBefore)).resolves.toEqual({
      requestId: 7,
      trigger: 'retry',
      claim: '00000000-0000-4000-8000-000000000001',
    });
    const { text, params } = sent();
    expect(text).toMatch(/^\s*update "request_automation_deferrals"/);
    expect(text).not.toMatch(/delete/);
    expect(text).toContain('d.claim_id is null or d.claimed_at <');
    expect(text).toContain('order by d.created_at, d.request_id');
    expect(text).toContain('for update skip locked');
    expect(params).toContain(staleBefore.toISOString());
  });

  it('removes a deferral only with the claim its attempt ran under', async () => {
    const { repository, sent } = makeRepository();
    await repository.finish(7, '00000000-0000-4000-8000-000000000001');
    const { text, params } = sent();
    expect(text).toMatch(
      /^delete from "request_automation_deferrals" where \("request_automation_deferrals"\."request_id" = \$1 and "request_automation_deferrals"\."claim_id" = \$2\)/,
    );
    expect(params).toEqual([7, '00000000-0000-4000-8000-000000000001']);
  });

  it('answers null once nothing is deferred', async () => {
    const { repository } = makeRepository();
    await expect(repository.claimNext(new Date())).resolves.toBeNull();
  });
});
