/** The Goodreads work of a book page: every edition of a book shares it. A book page carries one work. */
export function parseWorkId(html: string): string | null {
  return /"__typename":"Work","id":"[^"]+","legacyId":(\d+)/.exec(html)?.[1] ?? null;
}
