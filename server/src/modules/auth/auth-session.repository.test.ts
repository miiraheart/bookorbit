import { Test } from '@nestjs/testing';
import { DB } from '../../db/db.module';
import * as schema from '../../db/schema';
import { AuthSessionRepository, SESSION_MAX_AGE_REACHED } from './auth-session.repository';

const DAY = 24 * 60 * 60 * 1000;
const now = new Date('2026-09-12T12:00:00Z');
const expiresAt = new Date(now.getTime() + 60_000);
const maxAgeMs = 30 * DAY;
const session = {
  id: 7,
  userId: 2,
  tokenVersion: 3,
  authenticationMethod: 'password',
  clientKind: 'native',
  revokedAt: null,
  createdAt: new Date(now.getTime() - DAY),
  expiresAt,
};
const token = {
  id: 10,
  sessionId: 7,
  userId: 2,
  tokenHash: 'old',
  authenticationMethod: 'password',
  revokedAt: null,
  rotatedAt: null,
  replacedByTokenHash: null,
  expiresAt,
};
const params = { sessionId: 7, userId: 2, tokenVersion: 3, tokenHashes: ['old', 'next', 'latest'], expiresAt, now, graceMs: 30_000, maxAgeMs };

async function fixture(options: { session?: object | null; user?: object | null; tokens?: object[] } = {}) {
  const results = [
    options.user === null ? [] : [options.user ?? { active: true, tokenVersion: 3 }],
    options.session === null ? [] : [options.session ?? session],
    options.tokens ?? [token],
  ];
  const writes: { table: unknown; value: unknown }[] = [];
  const tx = {
    select: vi.fn(() => {
      const result = results.shift();
      const query = {
        from: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        for: vi.fn().mockResolvedValue(result),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve),
      };
      return query;
    }),
    update: vi.fn((table: unknown) => ({
      set: (value: unknown) => {
        writes.push({ table, value });
        return { where: vi.fn().mockResolvedValue({ rowCount: 1 }) };
      },
    })),
    insert: vi.fn((table: unknown) => ({
      values: (value: object) => {
        writes.push({ table, value });
        return { returning: vi.fn().mockResolvedValue([{ id: 11, ...value }]) };
      },
    })),
  };
  const db = { transaction: vi.fn((callback: (transaction: typeof tx) => unknown) => Promise.resolve(callback(tx))) };
  const module = await Test.createTestingModule({ providers: [AuthSessionRepository, { provide: DB, useValue: db }] }).compile();
  return { repository: module.get(AuthSessionRepository), tx, writes };
}

describe('AuthSessionRepository refresh transactions', () => {
  it('rotates once, keeps the session identity, and updates only the related OIDC lifetime', async () => {
    const { repository, writes } = await fixture();
    const result = await repository.exchange(params);
    expect(result).toMatchObject({ session: { id: 7 }, refresh: { tokenHash: 'next', sessionId: 7 }, tokenIndex: 1 });
    expect(writes).toContainEqual({ table: schema.refreshTokens, value: { revokedAt: now, rotatedAt: now, replacedByTokenHash: 'next' } });
    expect(writes).toContainEqual({ table: schema.authSessions, value: { expiresAt } });
    expect(writes).toContainEqual({ table: schema.users, value: expect.objectContaining({ lastAuthenticatedAt: now }) });
  });

  it('recovers an already committed replacement without another write', async () => {
    const { repository, writes } = await fixture({
      tokens: [
        { ...token, revokedAt: now, rotatedAt: now, replacedByTokenHash: 'next' },
        { ...token, id: 11, tokenHash: 'next' },
      ],
    });
    expect(await repository.exchange(params)).toMatchObject({ tokenIndex: 1, refresh: { tokenHash: 'next' } });
    expect(writes).toEqual([]);
  });

  it('recovers a bounded chain after another caller has already rotated the replacement', async () => {
    const { repository, writes } = await fixture({
      tokens: [
        { ...token, revokedAt: now, rotatedAt: now, replacedByTokenHash: 'next' },
        { ...token, id: 11, tokenHash: 'next', revokedAt: now, rotatedAt: now, replacedByTokenHash: 'latest' },
        { ...token, id: 12, tokenHash: 'latest' },
      ],
    });
    expect(await repository.exchange(params)).toMatchObject({ tokenIndex: 2 });
    expect(writes).toEqual([]);
  });

  it.each([
    ['expired grace', { revokedAt: now, rotatedAt: new Date(now.getTime() - 30_001), replacedByTokenHash: 'next' }],
    ['explicit revocation', { revokedAt: now }],
    ['future rotation', { revokedAt: now, rotatedAt: new Date(now.getTime() + 1), replacedByTokenHash: 'next' }],
    ['broken successor', { revokedAt: now, rotatedAt: now, replacedByTokenHash: 'different' }],
  ])('revokes only the affected family after %s', async (_name, changes) => {
    const { repository, writes, tx } = await fixture({
      tokens: [
        { ...token, ...changes },
        { ...token, tokenHash: 'next' },
      ],
    });
    expect(await repository.exchange(params)).toBeNull();
    expect(writes).toContainEqual({ table: schema.authSessions, value: { revokedAt: now } });
    expect(tx.update).not.toHaveBeenCalledWith(schema.users);
  });

  it.each([
    { session: null },
    { session: { ...session, revokedAt: now } },
    { session: { ...session, expiresAt: now } },
    { session: { ...session, tokenVersion: 2 } },
    { user: null },
    { user: { active: false, tokenVersion: 3 } },
    { user: { active: true, tokenVersion: 4 } },
    { tokens: [] },
    { tokens: [{ ...token, expiresAt: now }] },
  ])('refuses an invalid session/account/token without minting or mutating credentials: %j', async (options) => {
    const { repository, writes } = await fixture(options);
    expect(await repository.exchange(params)).toBeNull();
    expect(writes).toEqual([]);
  });

  it('cannot recover through a successor explicitly revoked after rotation', async () => {
    const { repository, writes } = await fixture({
      tokens: [
        { ...token, revokedAt: now, rotatedAt: now, replacedByTokenHash: 'next' },
        { ...token, tokenHash: 'next', revokedAt: now },
      ],
    });
    expect(await repository.exchange(params)).toBeNull();
    expect(writes.some((write) => write.table === schema.users)).toBe(false);
  });

  describe('absolute session lifetime', () => {
    const daysAgo = (days: number) => new Date(now.getTime() - days * DAY);

    it('refreshes on day 29 and caps every new expiry at day 30', async () => {
      const createdAt = daysAgo(29);
      const deadline = new Date(createdAt.getTime() + maxAgeMs);
      const { repository, writes } = await fixture({ session: { ...session, createdAt } });
      const result = await repository.exchange({ ...params, expiresAt: new Date(now.getTime() + 7 * DAY) });
      expect(result).toMatchObject({ tokenIndex: 1, session: { expiresAt: deadline }, refresh: { expiresAt: deadline, createdAt: now } });
      expect(writes).toContainEqual({ table: schema.authSessions, value: { expiresAt: deadline } });
      expect(writes).toContainEqual({ table: schema.oidcSessions, value: { expiresAt: deadline } });
    });

    it('keeps the sliding window while it ends before the lifetime', async () => {
      const { repository, writes } = await fixture({ session: { ...session, createdAt: daysAgo(10) } });
      await repository.exchange(params);
      expect(writes).toContainEqual({ table: schema.authSessions, value: { expiresAt } });
    });

    it('refuses on day 31 with its own reason and ends the sign-in, even with the expiries already capped', async () => {
      const createdAt = daysAgo(31);
      const deadline = new Date(createdAt.getTime() + maxAgeMs);
      const { repository, writes, tx } = await fixture({
        session: { ...session, createdAt, expiresAt: deadline },
        tokens: [{ ...token, expiresAt: deadline }],
      });
      expect(await repository.exchange(params)).toBe(SESSION_MAX_AGE_REACHED);
      expect(writes).toEqual([
        { table: schema.authSessions, value: { revokedAt: now } },
        { table: schema.refreshTokens, value: { revokedAt: now } },
        { table: schema.oidcSessions, value: { revoked: true } },
      ]);
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it('gives the same reason again to a browser that retries after the refusal', async () => {
      const createdAt = daysAgo(31);
      const { repository, writes } = await fixture({ session: { ...session, createdAt, revokedAt: now } });
      expect(await repository.exchange(params)).toBe(SESSION_MAX_AGE_REACHED);
      expect(writes).toEqual([]);
    });

    it('does not hand back a grace-window replacement once the lifetime is over', async () => {
      const { repository } = await fixture({
        session: { ...session, createdAt: new Date(now.getTime() - maxAgeMs) },
        tokens: [
          { ...token, revokedAt: now, rotatedAt: now, replacedByTokenHash: 'next' },
          { ...token, id: 11, tokenHash: 'next' },
        ],
      });
      expect(await repository.exchange(params)).toBe(SESSION_MAX_AGE_REACHED);
    });

    it('treats a sign-in that went unused before its lifetime ended as an ordinary expiry', async () => {
      const { repository, writes } = await fixture({ session: { ...session, createdAt: daysAgo(31), expiresAt: daysAgo(10) } });
      expect(await repository.exchange(params)).toBeNull();
      expect(writes).toEqual([]);
    });

    it('ends a sign-in from before the limit existed, whose stored expiry runs past day 30', async () => {
      const { repository } = await fixture({ session: { ...session, createdAt: daysAgo(31), expiresAt: new Date(now.getTime() + 5 * DAY) } });
      expect(await repository.exchange(params)).toBe(SESSION_MAX_AGE_REACHED);
    });

    it('keeps the ordinary refusal for a sign-in that was revoked before its lifetime ended', async () => {
      const createdAt = daysAgo(31);
      const deadline = new Date(createdAt.getTime() + maxAgeMs);
      const { repository, writes } = await fixture({
        session: { ...session, createdAt, expiresAt: deadline, revokedAt: new Date(deadline.getTime() - DAY) },
      });
      expect(await repository.exchange(params)).toBeNull();
      expect(writes).toEqual([]);
    });

    it('caps a replacement from before the limit when a lost response is recovered', async () => {
      const createdAt = daysAgo(29);
      const deadline = new Date(createdAt.getTime() + maxAgeMs);
      const lateExpiry = new Date(now.getTime() + 7 * DAY);
      const { repository, writes } = await fixture({
        session: { ...session, createdAt, expiresAt: lateExpiry },
        tokens: [
          { ...token, revokedAt: now, rotatedAt: now, replacedByTokenHash: 'next' },
          { ...token, id: 11, tokenHash: 'next', expiresAt: lateExpiry },
        ],
      });
      expect(await repository.exchange(params)).toMatchObject({ tokenIndex: 1, session: { expiresAt: deadline }, refresh: { expiresAt: deadline } });
      expect(writes).toEqual([
        { table: schema.refreshTokens, value: { expiresAt: deadline } },
        { table: schema.authSessions, value: { expiresAt: deadline } },
        { table: schema.oidcSessions, value: { expiresAt: deadline } },
      ]);
    });

    it('still refuses a changed account without a reason, whatever its age', async () => {
      const { repository, writes } = await fixture({ session: { ...session, createdAt: daysAgo(31) }, user: { active: true, tokenVersion: 4 } });
      expect(await repository.exchange(params)).toBeNull();
      expect(writes).toEqual([]);
    });
  });
});
