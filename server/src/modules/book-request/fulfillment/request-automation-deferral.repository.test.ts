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
  it('keeps the first deferral of a request', async () => {
    const { repository, sent } = makeRepository();
    await repository.defer(7, 'approval');
    const { text, params } = sent();
    expect(text).toMatch(/^insert into "request_automation_deferrals"/);
    expect(text).toContain('on conflict ("request_id") do nothing');
    expect(params).toEqual([7, 'approval']);
  });

  it('takes the oldest deferral away in one statement, skipping a row another server holds', async () => {
    const { repository, query, sent } = makeRepository();
    query.mockResolvedValueOnce({ rows: [{ request_id: '7', trigger: 'retry' }] });
    await expect(repository.takeNext()).resolves.toEqual({ requestId: 7, trigger: 'retry' });
    const { text } = sent();
    expect(text).toMatch(/^\s*delete from "request_automation_deferrals"/);
    expect(text).toContain('order by d.created_at, d.request_id');
    expect(text).toContain('for update skip locked');
    expect(text).toMatch(
      /returning "request_automation_deferrals"\."request_id" as request_id, "request_automation_deferrals"\."trigger" as trigger/,
    );
  });

  it('answers null once nothing is deferred', async () => {
    const { repository } = makeRepository();
    await expect(repository.takeNext()).resolves.toBeNull();
  });
});
