import { readFileSync } from 'fs';
import { join, resolve } from 'path';

import { SharedTypes } from './body-keys';
import { extractCalls, type ClientCall } from './client-calls';
import { checkContract, type Finding, type Unread } from './contract';
import { DtoIndex } from './dto-fields';
import { extractRoutes, type ServerRoute } from './server-routes';
import { parseTree, stringConsts } from './source-files';

/**
 * Guard rail: every call the client makes reaches a server route with that method, and every field
 * it sends in a JSON body is one the route's DTO admits (`forbidNonWhitelisted` refuses the rest with
 * a 400). Where both sides name a shared type for the answer, they name the same one.
 *
 * Read from source only: decorators, literals and object literals, no type checker. What the reader
 * cannot follow (a URL or a body built elsewhere) is listed apart, so it can only shrink.
 *
 * `api-contract-baseline.json` holds today's mismatches: `known` are real ones, each with its tracker
 * id; `accepted` are calls the reader gets wrong, each with the reason; `unread` lists what it cannot
 * follow. A new entry fails; an entry that no longer occurs fails too, so the file shrinks as they
 * are fixed. Adding to it is a change of its own.
 */

const ROOT = resolve(__dirname, '../../../../..');

interface Baseline {
  known: Record<string, string>;
  accepted: Record<string, string>;
  unread: string[];
}

const baseline = JSON.parse(readFileSync(join(__dirname, 'api-contract-baseline.json'), 'utf8')) as Baseline;

/** Below these, the reader has stopped finding things and a green run would prove nothing. */
const FLOOR = { routes: 1050, calls: 850, matched: 760, bodiesChecked: 210 };

let routes: ServerRoute[];
let calls: ClientCall[];
let findings: Finding[];
let unread: Unread[];
let matched: number;
let bodiesChecked: number;

beforeAll(async () => {
  const [server, client, shared] = await Promise.all([
    parseTree(ROOT, 'server/src'),
    parseTree(ROOT, 'client/src', true),
    parseTree(ROOT, 'packages/types/src'),
  ]);
  ({ routes } = extractRoutes(server, stringConsts(server)));
  calls = extractCalls(client, new SharedTypes(shared));
  const dtos = new DtoIndex(server);
  ({ findings, unread, matched } = checkContract(routes, calls, dtos));
  bodiesChecked = calls.filter((call) => call.bodyKeys !== null).length;
}, 60_000);

describe('client and server agree on the API', () => {
  it('still reads enough of both sides for a pass to mean something', () => {
    expect(routes.length).toBeGreaterThanOrEqual(FLOOR.routes);
    expect(calls.length).toBeGreaterThanOrEqual(FLOOR.calls);
    expect(matched).toBeGreaterThanOrEqual(FLOOR.matched);
    expect(bodiesChecked).toBeGreaterThanOrEqual(FLOOR.bodiesChecked);
  });

  it('has no mismatch beyond the known and accepted ones', () => {
    const listed = new Set([...Object.keys(baseline.known), ...Object.keys(baseline.accepted)]);
    expect(findings.filter((finding) => !listed.has(finding.key)).map((finding) => `${finding.key}  (${finding.where})`)).toEqual([]);
  });

  it('lists no known or accepted mismatch that is gone', () => {
    const found = new Set(findings.map((finding) => finding.key));
    expect([...Object.keys(baseline.known), ...Object.keys(baseline.accepted)].filter((key) => !found.has(key))).toEqual([]);
  });

  it('reads every call it read before, and lists none it now reads', () => {
    const now = [...new Set(unread.map((entry) => entry.key))].sort();
    expect(now.filter((key) => !baseline.unread.includes(key))).toEqual([]);
    expect(baseline.unread.filter((key) => !now.includes(key))).toEqual([]);
  });
});
