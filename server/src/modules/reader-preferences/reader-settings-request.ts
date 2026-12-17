import { BadRequestException } from '@nestjs/common';
import type { FastifyReply } from 'fastify';

import type { RequestClock } from './reader-settings-ordering';

/** On every reader settings answer: the server's clock, from which a client learns how far its own is off. */
export const SERVER_TIME_HEADER = 'x-server-time';
/** On a save whose change times are on the device clock: that clock when the request left. */
export const SENT_AT_HEADER = 'x-sent-at';

/** The server's now, read once when the request arrived, with the client's send time if it gave one. */
export function requestClock(sentAtHeader: string | undefined): RequestClock {
  const now = Date.now();
  if (sentAtHeader === undefined) return { now };
  const sentAt = Number(sentAtHeader);
  if (!Number.isSafeInteger(sentAt) || sentAt < 1) throw new BadRequestException(`"${SENT_AT_HEADER}" must be a positive whole number of ms`);
  return { now, sentAt };
}

export function sendServerTime(reply: FastifyReply, request: RequestClock): void {
  void reply.header(SERVER_TIME_HEADER, String(request.now));
}

/**
 * A save that carried change times is answered with the settings the server kept, so the client can
 * show what won. An older client that sent none gets the empty answer it always had.
 */
export function answerSave(reply: FastifyReply, request: RequestClock, timed: boolean, settings: Record<string, unknown> | null) {
  sendServerTime(reply, request);
  if (!timed) {
    void reply.status(204);
    return undefined;
  }
  void reply.status(200);
  return { settings };
}
