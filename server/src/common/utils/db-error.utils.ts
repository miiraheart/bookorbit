/**
 * Postgres error inspection that survives the ORM wrapper.
 *
 * Drizzle wraps every failed query in a `DrizzleQueryError` and hangs the driver's error off
 * `cause`, so a predicate that only reads `error.code` silently stops matching the moment a
 * query goes through Drizzle rather than the raw pool. That failure is invisible in tests that
 * reject with a hand-built `{ code }` object, and shows up in production as a 500 where a
 * translated conflict was expected. Both shapes are checked here so neither can regress.
 */

import { HttpException } from '@nestjs/common';
import { DrizzleQueryError } from 'drizzle-orm';
import { DatabaseError } from 'pg';

/** Postgres `unique_violation`. */
const UNIQUE_VIOLATION = '23505';

type PostgresErrorFields = { code?: unknown; constraint?: string };

export function isUniqueViolation(error: unknown, constraints?: readonly string[]): boolean {
  if (!error || typeof error !== 'object') return false;

  const candidate = error as PostgresErrorFields & { cause?: PostgresErrorFields };
  const violation = candidate.code === UNIQUE_VIOLATION ? candidate : candidate.cause;
  if (violation?.code !== UNIQUE_VIOLATION) return false;
  return !constraints || (violation.constraint !== undefined && constraints.includes(violation.constraint));
}

/**
 * The driver's reason for a failed query, such as the constraint it violated. A
 * `DrizzleQueryError` message is only the SQL and its bound parameters, which reads as if a row
 * value were the problem; null for anything else, whose own message already says what happened.
 */
export function queryFailureReason(error: unknown): string | null {
  if (!(error instanceof DrizzleQueryError)) return null;
  return error.cause?.message || null;
}

/**
 * The SQLSTATE of a failed query, raised straight off the pool or wrapped by Drizzle. Only the
 * driver's own error type is read: Node system errors carry five-character codes such as `EPIPE`
 * and `EPERM` that would otherwise pass for SQLSTATE values.
 */
export function postgresErrorCode(error: unknown): string | null {
  const driverError = error instanceof DrizzleQueryError ? error.cause : error;
  return driverError instanceof DatabaseError ? (driverError.code ?? null) : null;
}

/**
 * SQLSTATE codes that say the database is out of reach for now, not that the query was wrong:
 * connection exceptions, the server short of resources, shutting down or starting, an idle session
 * cut. Protocol violations (08P01), configuration limits (53400) and cancelled statements (57014)
 * are left out: trying the same work again would meet them again.
 */
const UNREACHABLE_SQLSTATES = new Set([
  '08000',
  '08001',
  '08003',
  '08004',
  '08006',
  '08007',
  '53000',
  '53100',
  '53200',
  '53300',
  '57P01',
  '57P02',
  '57P03',
  '57P05',
]);
/** Node socket and name lookup failures: the database host is down or unreachable. */
const UNREACHABLE_SOCKET_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENOTFOUND',
  'EPIPE',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);
/** The pg pool and client say these without a code when a connection drops, cannot be had or stops answering. */
const UNREACHABLE_MESSAGES = [
  /connection terminated/i,
  /timeout exceeded when trying to connect/i,
  /connection refused/i,
  /not queryable/i,
  /query read timeout/i,
];

/**
 * Whether a failure says the database is out of reach, rather than that something is wrong with
 * the work itself. Work that failed this way can be tried again later as it is; counting it as the
 * work's own failure would give up on it during an outage. The whole `cause` chain is read, since
 * Drizzle and callers wrap the driver's error. An HTTP error never counts: a 5xx from a service can
 * be a lasting state (a rejected key, a missing tool), and its message may carry what a person typed.
 */
export function isDatabaseUnreachable(error: unknown): boolean {
  for (let current: unknown = error, depth = 0; current && typeof current === 'object' && depth < 8; depth++) {
    if (current instanceof HttpException) return false;
    if (current instanceof DatabaseError) return UNREACHABLE_SQLSTATES.has(current.code ?? '');
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string' && UNREACHABLE_SOCKET_CODES.has(code)) return true;
    // A failed query's message is its SQL and the values it sent, so only the driver's error under it is read.
    const message = current instanceof DrizzleQueryError ? undefined : (current as { message?: unknown }).message;
    if (typeof message === 'string' && UNREACHABLE_MESSAGES.some((pattern) => pattern.test(message))) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}
