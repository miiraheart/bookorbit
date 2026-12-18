import { ANY, type ClientCall } from './client-calls';
import type { DtoIndex } from './dto-fields';
import type { ServerRoute } from './server-routes';

export type FindingKind = 'no-route' | 'wrong-method' | 'unknown-body-field' | 'other-response-type';

export interface Finding {
  kind: FindingKind;
  /** Stable across line moves: kind, method, path pattern, field and the client file. */
  key: string;
  where: string;
}

export interface Unread {
  key: string;
  where: string;
}

/** How well a route's path fits a call's, as Fastify picks: a fixed segment beats a parameter. */
function fit(route: string[], call: string[]): number | null {
  let score = 0;
  for (let index = 0; index < call.length; index++) {
    const own = route[index];
    if (own === '*') return score;
    if (own === undefined) return null;
    const theirs = call[index]!;
    if (own === theirs) score += 2;
    else if (own.startsWith(':')) score += 1;
    else if (theirs === ANY) score += 0;
    else return null;
  }
  return route.length === call.length ? score : null;
}

/**
 * The route a call reaches. A fixed segment beats a parameter, as in Fastify; a value the client fills
 * in may be any fixed segment too, so among the routes with the call's method the closest fit wins.
 */
function reach(routes: ServerRoute[], call: string[], method: string | null): { fits: boolean; route: ServerRoute | null } {
  let top = -1;
  let route: ServerRoute | null = null;
  let fits = false;
  for (const candidate of routes) {
    const score = fit(candidate.segments, call);
    if (score === null) continue;
    fits = true;
    if ((candidate.method === method || candidate.method === 'ALL') && score > top) [top, route] = [score, candidate];
  }
  return { fits, route };
}

/** Each client call checked against the server's routes and DTOs; what cannot be read is listed apart. */
export function checkContract(
  routes: ServerRoute[],
  calls: ClientCall[],
  dtos: DtoIndex,
): { findings: Finding[]; unread: Unread[]; matched: number } {
  const findings: Finding[] = [];
  const unread: Unread[] = [];
  let matched = 0;
  for (const call of calls) {
    const where = `${call.file}:${call.line}`;
    if (!call.segments) {
      unread.push({ key: `url ${call.file} ${call.urlText}`, where });
      continue;
    }
    const path = '/' + call.segments.join('/');
    const label = `${call.method ?? '?'} ${path} ${call.file}`;
    const { fits, route } = reach(routes, call.segments, call.method);
    if (!fits) {
      findings.push({ kind: 'no-route', key: `no-route ${label}`, where });
      continue;
    }
    if (!call.method) {
      unread.push({ key: `method ${call.file} ${path}`, where });
      continue;
    }
    if (!route) {
      findings.push({ kind: 'wrong-method', key: `wrong-method ${label}`, where });
      continue;
    }
    matched += 1;
    if (call.bodyUnread) unread.push({ key: `body ${call.method} ${path} ${call.file}`, where });
    if (call.bodyKeys && route.bodyDto) {
      const allowed = dtos.fields(route.bodyDto);
      if (!allowed) unread.push({ key: `dto ${route.bodyDto.name}`, where: route.file });
      else {
        for (const key of call.bodyKeys) {
          if (!allowed.has(key)) findings.push({ kind: 'unknown-body-field', key: `unknown-body-field ${label} ${key}`, where });
        }
      }
    }
    if (call.expects && route.returns && call.expects !== route.returns) {
      findings.push({ kind: 'other-response-type', key: `other-response-type ${label} ${call.expects}!=${route.returns}`, where });
    }
  }
  return { findings, unread, matched };
}
