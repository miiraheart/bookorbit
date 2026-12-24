import {
  BadGatewayException,
  BadRequestException,
  GatewayTimeoutException,
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { DrizzleQueryError } from 'drizzle-orm';
import { DatabaseError } from 'pg';
import { describe, expect, it } from 'vitest';

import { isDatabaseUnreachable, isUniqueViolation, postgresErrorCode, queryFailureReason } from './db-error.utils';

describe('isUniqueViolation', () => {
  it('matches the driver error raised straight off the pool', () => {
    expect(isUniqueViolation(Object.assign(new Error('duplicate key'), { code: '23505' }))).toBe(true);
  });

  it('matches the driver error Drizzle has wrapped', () => {
    // The shape a real query throws: DrizzleQueryError carries no code of its own and holds the
    // pg DatabaseError on `cause`. Reading only `error.code` here is what turned a 409 into a 500.
    const wrapped = new Error('Failed query', { cause: Object.assign(new Error('duplicate key'), { code: '23505' }) });
    expect(isUniqueViolation(wrapped)).toBe(true);
  });

  it('can restrict a match to specific constraints', () => {
    const error = Object.assign(new DatabaseError('duplicate key', 0, 'error'), { code: '23505', constraint: 'users_username_lower_uidx' });
    const wrapped = new DrizzleQueryError('insert into users', [], error);

    expect(isUniqueViolation(error, ['users_username_lower_uidx'])).toBe(true);
    expect(isUniqueViolation(wrapped, ['users_username_unique', 'users_username_lower_uidx'])).toBe(true);
    expect(isUniqueViolation(wrapped, ['users_email_lower_uidx'])).toBe(false);
    expect(isUniqueViolation({ code: '23505' }, ['users_username_lower_uidx'])).toBe(false);
    expect(isUniqueViolation({ code: '23514', constraint: 'users_username_lower_uidx' }, ['users_username_lower_uidx'])).toBe(false);
  });

  it('ignores other Postgres failures', () => {
    expect(isUniqueViolation(Object.assign(new Error('not null'), { code: '23502' }))).toBe(false);
    expect(isUniqueViolation(new Error('boom', { cause: { code: '23503' } }))).toBe(false);
  });

  it('ignores anything that is not an error object', () => {
    expect(isUniqueViolation(null)).toBe(false);
    expect(isUniqueViolation('23505')).toBe(false);
    expect(isUniqueViolation(undefined)).toBe(false);
  });
});

describe('queryFailureReason', () => {
  const constraintMessage = 'new row for relation "user_book_status" violates check constraint "user_book_status_finished_after_started_chk"';

  function checkViolation(): DatabaseError {
    return Object.assign(new DatabaseError(constraintMessage, 0, 'error'), {
      code: '23514',
      constraint: 'user_book_status_finished_after_started_chk',
      detail: 'Failing row contains (1, 2159, read, manual, ...).',
    });
  }

  it("returns the driver's reason instead of the SQL and parameters Drizzle reports", () => {
    const error = new DrizzleQueryError('insert into "user_book_status" ("user_id", "status") values ($1, $2)', [1, 'read'], checkViolation());

    expect(error.message).toContain('params: 1,read');
    expect(queryFailureReason(error)).toBe(constraintMessage);
  });

  it('leaves the failing row out of the reason', () => {
    expect(queryFailureReason(new DrizzleQueryError('select 1', [], checkViolation()))).not.toContain('Failing row');
  });

  it('returns null when Drizzle has no driver error to report', () => {
    expect(queryFailureReason(new DrizzleQueryError('select 1', []))).toBeNull();
    expect(queryFailureReason(new DrizzleQueryError('select 1', [], new Error('')))).toBeNull();
  });

  it('returns null for errors that are not failed queries, whose own message already explains them', () => {
    expect(queryFailureReason(new Error('Audiobookshelf request failed', { cause: new Error('socket hang up') }))).toBeNull();
    expect(queryFailureReason(checkViolation())).toBeNull();
    expect(queryFailureReason('Failed query')).toBeNull();
    expect(queryFailureReason(null)).toBeNull();
  });
});

describe('postgresErrorCode', () => {
  function statementTimeout(): DatabaseError {
    return Object.assign(new DatabaseError('canceling statement due to statement timeout', 0, 'error'), { code: '57014' });
  }

  it('reads the SQLSTATE of a driver error Drizzle has wrapped', () => {
    expect(postgresErrorCode(new DrizzleQueryError('select 1', [], statementTimeout()))).toBe('57014');
  });

  it('reads the SQLSTATE of a driver error raised straight off the pool', () => {
    expect(postgresErrorCode(statementTimeout())).toBe('57014');
  });

  it('does not mistake a Node system error code for a SQLSTATE', () => {
    const socketError = Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });
    expect(postgresErrorCode(new DrizzleQueryError('select 1', [], socketError))).toBeNull();
    expect(postgresErrorCode(socketError)).toBeNull();
  });

  it('returns null when there is no driver error', () => {
    expect(postgresErrorCode(new DrizzleQueryError('select 1', []))).toBeNull();
    expect(postgresErrorCode(new Error('query failed', { cause: { code: '23505' } }))).toBeNull();
    expect(postgresErrorCode('57014')).toBeNull();
    expect(postgresErrorCode(null)).toBeNull();
  });
});

describe('isDatabaseUnreachable', () => {
  const pgError = (code: string) => Object.assign(new DatabaseError('down', 0, 'error'), { code });

  it('names the database being out of reach, however it is wrapped', () => {
    for (const code of ['08006', '08001', '08003', '57P01', '57P03', '57P05', '53300', '53100']) {
      expect(isDatabaseUnreachable(pgError(code))).toBe(true);
      expect(isDatabaseUnreachable(new DrizzleQueryError('select 1', [], pgError(code)))).toBe(true);
    }
    for (const code of ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'EPIPE']) {
      expect(isDatabaseUnreachable(Object.assign(new Error('socket'), { code }))).toBe(true);
      expect(isDatabaseUnreachable(new Error('wrapped', { cause: Object.assign(new Error('socket'), { code }) }))).toBe(true);
    }
    expect(isDatabaseUnreachable(new Error('Connection terminated unexpectedly'))).toBe(true);
    expect(isDatabaseUnreachable(new Error('timeout exceeded when trying to connect'))).toBe(true);
    expect(isDatabaseUnreachable(new Error('Client has encountered a connection error and is not queryable'))).toBe(true);
    expect(isDatabaseUnreachable(new Error('Query read timeout'))).toBe(true);
  });

  it('never reads the outage words out of the values a failed query sent', () => {
    const badTitle = new DrizzleQueryError('insert into book_requests (title) values ($1)', ['Connection Refused\u0000'], pgError('22021'));
    expect(isDatabaseUnreachable(badTitle)).toBe(false);
    const dropped = new DrizzleQueryError('select 1', [], new Error('Connection terminated unexpectedly'));
    expect(isDatabaseUnreachable(dropped)).toBe(true);
  });

  it('never counts an HTTP error, which can be a lasting state and carry what a person typed', () => {
    expect(isDatabaseUnreachable(new ServiceUnavailableException('ffmpeg is not available'))).toBe(false);
    expect(isDatabaseUnreachable(new GatewayTimeoutException())).toBe(false);
    expect(isDatabaseUnreachable(new BadGatewayException('Prowlarr rejected the API key'))).toBe(false);
    expect(isDatabaseUnreachable(new BadRequestException('Title "Connection refused" is too long'))).toBe(false);
  });

  it('leaves out what is wrong with the work itself, and states that would come back on every try', () => {
    for (const code of ['23505', '22P02', '08P01', '53400', '57014', '57P04']) expect(isDatabaseUnreachable(pgError(code))).toBe(false);
    expect(isDatabaseUnreachable(new Error('cannot read title of undefined'))).toBe(false);
    expect(isDatabaseUnreachable(new InternalServerErrorException())).toBe(false);
    expect(isDatabaseUnreachable(Object.assign(new Error('no such file'), { code: 'ENOENT' }))).toBe(false);
    expect(isDatabaseUnreachable('down')).toBe(false);
  });
});
