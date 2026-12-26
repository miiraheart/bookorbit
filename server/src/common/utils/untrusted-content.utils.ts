import type { FastifyReply } from 'fastify';

const TOKEN = "[!#$%&'*+.^_`|~0-9A-Za-z-]+";
const MEDIA_TYPE = new RegExp(`^${TOKEN}/(${TOKEN})(?:[ \\t]*;[ \\t]*${TOKEN}=(?:${TOKEN}|"[ !#-\\[\\]-~]*"))*$`);

/**
 * The media type to send for a file whose type was declared by the file's author. A script is named as
 * plain text, so no page of the app can load it as code; every other well formed type is kept.
 */
export function inertContentType(declared: string): string {
  const type = declared.trim();
  const subtype = MEDIA_TYPE.exec(type)?.[1];
  if (!subtype) return 'application/octet-stream';
  return /script/i.test(subtype) ? 'text/plain; charset=utf-8' : type;
}

/** For content the app did not write: opened on its own, it runs no script and has no access to the app. */
export function setUntrustedContentHeaders(reply: FastifyReply): void {
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header('Content-Security-Policy', "default-src 'none'; sandbox");
}
