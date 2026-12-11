/** What a Goodreads book page says about its edition: the work every edition shares, and the edition's language. */
export interface EditionFacts {
  workId: string | null;
  /** Lower case, as Goodreads names it (`english`, `french`); empty when the page names none. */
  language: string;
}

/** A book page carries one work and one language: those of the edition it shows. */
export function parseEditionFacts(html: string): EditionFacts {
  return {
    workId: /"__typename":"Work","id":"[^"]+","legacyId":(\d+)/.exec(html)?.[1] ?? null,
    language: (/"language":\{"__typename":"Language","name":"([^"]{1,32})"\}/.exec(html)?.[1] ?? '').toLowerCase(),
  };
}

export function parseWorkId(html: string): string | null {
  return parseEditionFacts(html).workId;
}
