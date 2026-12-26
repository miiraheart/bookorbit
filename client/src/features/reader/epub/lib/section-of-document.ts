/** The section a chapter document shows; a fixed layout spread shows two documents, each its own section. */
export function sectionOfDocument(contents: readonly { index: number; doc?: Document }[] | undefined, doc: Document): number | null {
  return contents?.find((content) => content.doc === doc)?.index ?? null
}
